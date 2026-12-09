"use client";

import { useEffect, useState, useCallback, use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  getEventById,
  getEventRegistrations,
  getPanels,
  updateCandidateStatusInEvent,
  bulkUpdateCandidateStatusInEvent,
  toggleCandidatePresentInEvent,
  toggleRegistrationCancelledInEvent,
  assignPanelInEvent,
  markRegistrationPaid,
  isConfirmedRegistration,
  isRegistrationCancelled,
  Event,
  Registration,
  Panel,
} from "@/lib/firebase";
import EventAdminNav from "@/components/EventAdminNav";
import { exportEventRegistrationsToCSV } from "@/lib/csvExport";
import styles from "@/app/admin/admin.module.css";
import tableStyles from "@/components/RegistrationTable.module.css";

interface CandidatesPageProps {
  params: Promise<{ eventId: string }>;
}

function VerdictBadge({ verdict }: { verdict?: string }) {
  if (!verdict || verdict === "pending") {
    return (
      <span
        style={{
          fontSize: "0.6875rem",
          fontWeight: 600,
          padding: "0.2rem 0.5rem",
          borderRadius: "999px",
          background: "rgba(148, 163, 184, 0.15)",
          color: "var(--text-muted)",
          border: "1px solid var(--border)",
        }}
      >
        Pending
      </span>
    );
  }
  if (verdict === "pass") {
    return (
      <span
        style={{
          fontSize: "0.6875rem",
          fontWeight: 700,
          padding: "0.2rem 0.5rem",
          borderRadius: "999px",
          background: "rgba(34, 197, 94, 0.15)",
          color: "#22c55e",
          border: "1px solid rgba(34, 197, 94, 0.3)",
        }}
      >
        PASS
      </span>
    );
  }
  return (
    <span
      style={{
        fontSize: "0.6875rem",
        fontWeight: 700,
        padding: "0.2rem 0.5rem",
        borderRadius: "999px",
        background: "rgba(239, 68, 68, 0.15)",
        color: "#ef4444",
        border: "1px solid rgba(239, 68, 68, 0.3)",
      }}
    >
      FAIL
    </span>
  );
}

export default function CandidatesPage({ params }: CandidatesPageProps) {
  const resolvedParams = use(params);
  const eventId = resolvedParams.eventId;

  const searchParams = useSearchParams();
  const initialStageFilter = searchParams.get("stage") || "all";

  const router = useRouter();
  const [event, setEvent] = useState<Event | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [panels, setPanels] = useState<Panel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters & Selection
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState(initialStageFilter);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetStage, setTargetStage] = useState("");
  const [resumeFilter, setResumeFilter] = useState<"all" | "missing" | "uploaded">("all");
  const [cancelledFilter, setCancelledFilter] = useState<"all" | "active" | "cancelled">("all");
  const [assigningRn, setAssigningRn] = useState<string | null>(null);
  const [markingPaidId, setMarkingPaidId] = useState<string | null>(null);
  const [togglingCancelledId, setTogglingCancelledId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [showIncomplete, setShowIncomplete] = useState(false);

  // Detail Modal & Notes Modal
  const [viewCandidate, setViewCandidate] = useState<Registration | null>(null);
  const [notesModal, setNotesModal] = useState<{
    name: string;
    rollNumber: string;
    panelName: string;
    verdict?: string;
    notes: string;
  } | null>(null);

  // Auth gate
  useEffect(() => {
    if (typeof window !== "undefined" && !sessionStorage.getItem("oyster_admin")) {
      router.replace("/admin/login");
    }
  }, [router]);

  // Sync searchParam changes to state
  useEffect(() => {
    const s = searchParams.get("stage");
    if (s) setStageFilter(s);
  }, [searchParams]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [ev, regs, pnls] = await Promise.all([
        getEventById(eventId),
        getEventRegistrations(eventId),
        getPanels(eventId),
      ]);
      if (!ev) {
        setError("Event not found.");
        return;
      }
      setEvent(ev);
      setRegistrations(regs);
      setPanels(pnls);
    } catch (err) {
      console.error(err);
      setError("Failed to load candidate registrations.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function handleSignOut() {
    sessionStorage.removeItem("oyster_admin");
    router.push("/admin/login");
  }

  async function handleTogglePresent(candidateId: string, currentPresent: boolean) {
    try {
      await toggleCandidatePresentInEvent(eventId, candidateId, !currentPresent);
      setRegistrations((prev) =>
        prev.map((r) => (r.rollNumber === candidateId ? { ...r, present: !currentPresent } : r))
      );
    } catch {
      alert("Failed to update attendance.");
    }
  }

  async function handleToggleCancelled(reg: Registration) {
    const id = reg.rollNumber || reg.email;
    if (!id) return;
    const currentlyCancelled = isRegistrationCancelled(reg);
    const nextCancelled = !currentlyCancelled;
    const hasCancelledStage = event?.stages.some((s) => s.id === "cancelled");
    const nextStatus = nextCancelled
      ? hasCancelledStage
        ? "cancelled"
        : undefined
      : reg.status === "cancelled"
      ? event?.stages[0]?.id || "registered"
      : undefined;

    setTogglingCancelledId(id);
    try {
      await toggleRegistrationCancelledInEvent(
        eventId,
        { rollNumber: reg.rollNumber, email: reg.email },
        nextCancelled,
        nextStatus
      );
      setRegistrations((prev) =>
        prev.map((r) =>
          (r.rollNumber && r.rollNumber === reg.rollNumber) ||
          (!r.rollNumber && r.email === reg.email)
            ? {
                ...r,
                cancelled: nextCancelled,
                ...(nextStatus ? { status: nextStatus } : {}),
              }
            : r
        )
      );
    } catch {
      alert("Failed to update cancellation status.");
    } finally {
      setTogglingCancelledId(null);
    }
  }

  async function handleSingleStatusChange(candidateId: string, newStatus: string) {
    try {
      await updateCandidateStatusInEvent(eventId, candidateId, newStatus);
      setRegistrations((prev) =>
        prev.map((r) => (r.rollNumber === candidateId ? { ...r, status: newStatus } : r))
      );
    } catch {
      alert("Failed to update status.");
    }
  }

  async function handleAssignPanel(rollNumber: string, panelId: string) {
    setAssigningRn(rollNumber);
    try {
      await assignPanelInEvent(eventId, rollNumber, panelId);
      setRegistrations((prev) =>
        prev.map((r) => (r.rollNumber === rollNumber ? { ...r, panelId } : r))
      );
    } catch {
      alert("Failed to assign panel.");
    } finally {
      setAssigningRn(null);
    }
  }

  async function handleMarkPaid(reg: Registration) {
    const id = reg.rollNumber || reg.email;
    if (!id) return;
    setMarkingPaidId(id);
    try {
      await markRegistrationPaid(eventId, {
        rollNumber: reg.rollNumber,
        email: reg.email,
      });
      setRegistrations((prev) =>
        prev.map((r) =>
          (r.rollNumber && r.rollNumber === reg.rollNumber) ||
          (!r.rollNumber && r.email === reg.email)
            ? { ...r, paymentStatus: "paid" }
            : r
        )
      );
      setViewCandidate((prev) =>
        prev &&
        ((prev.rollNumber && prev.rollNumber === reg.rollNumber) ||
          (!prev.rollNumber && prev.email === reg.email))
          ? { ...prev, paymentStatus: "paid" }
          : prev
      );
    } catch {
      alert("Failed to mark payment as paid.");
    } finally {
      setMarkingPaidId(null);
    }
  }

  async function handleSyncRazorpay() {
    setSyncing(true);
    try {
      const res = await fetch("/api/razorpay/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId }),
      });
      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || "Failed to sync with Razorpay.");
      }
      await loadData();
      alert(
        `Sync complete: checked ${result.checked} pending/failed order(s). ` +
        `Marked ${result.markedPaid} as Paid, ${result.markedFailed} as Failed.`
      );
    } catch (err: any) {
      console.error(err);
      alert(err.message || "Failed to sync payments with Razorpay.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleBulkStatusChange(specificStage?: string) {
    const stageToApply = specificStage || targetStage;
    if (selectedIds.length === 0 || !stageToApply) return;
    try {
      await bulkUpdateCandidateStatusInEvent(eventId, selectedIds, stageToApply);
      setRegistrations((prev) =>
        prev.map((r) => (selectedIds.includes(r.rollNumber) ? { ...r, status: stageToApply } : r))
      );
      setSelectedIds([]);
      setTargetStage("");
    } catch {
      alert("Failed to bulk update status.");
    }
  }

  function toggleSelectAll(filtered: Registration[]) {
    if (selectedIds.length === filtered.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((f) => f.rollNumber));
    }
  }

  function exportCSV() {
    exportEventRegistrationsToCSV(
      event,
      filtered,
      panels,
      `candidates_${(event?.name || "export").toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${stageFilter}.csv`
    );
  }

  // Helper: check if a candidate has a resume uploaded
  function hasResume(r: Registration): boolean {
    // Check resumeUrl field
    if (r.resumeUrl && r.resumeUrl.trim() !== "") return true;
    // Check formData for any file-type field with a URL value
    if (r.formData) {
      const fileFields = event?.formSchema.filter((f) => f.type === "file") || [];
      for (const field of fileFields) {
        const val = r.formData[field.id];
        if (typeof val === "string" && val.trim() !== "") return true;
      }
    }
    return false;
  }

  // Filtered registrations
  const confirmedRegistrations = registrations.filter(isConfirmedRegistration);
  const visiblePool = showIncomplete ? registrations : confirmedRegistrations;

  const filtered = visiblePool.filter((r) => {
    const isCancelled = isRegistrationCancelled(r);
    const statusMatch =
      stageFilter === "all" ||
      (stageFilter === "cancelled"
        ? isCancelled
        : (r.status || event?.stages[0]?.id || "registered") === stageFilter);
    const q = search.toLowerCase().trim();
    const textMatch =
      !q ||
      r.name.toLowerCase().includes(q) ||
      (r.rollNumber && r.rollNumber.toLowerCase().includes(q)) ||
      (r.email && r.email.toLowerCase().includes(q)) ||
      (r.department && r.department.toLowerCase().includes(q));
    const resumeMatch =
      resumeFilter === "all" ||
      (resumeFilter === "missing" && !hasResume(r)) ||
      (resumeFilter === "uploaded" && hasResume(r));
    const cancelledMatch =
      event?.type !== "workshop" ||
      cancelledFilter === "all" ||
      (cancelledFilter === "cancelled" && isCancelled) ||
      (cancelledFilter === "active" && !isCancelled);
    return statusMatch && textMatch && resumeMatch && cancelledMatch;
  });

  if (loading) {
    return (
      <div className={styles.loadingState}>
        <div className={styles.spinner} />
        <p>Loading candidate list…</p>
      </div>
    );
  }

  if (!event) {
    return (
      <div className={styles.page}>
        <main className={styles.main}>
          <div className={styles.errorBanner}>{error || "Event not found."}</div>
        </main>
      </div>
    );
  }

  const currentStageConfig = event.stages.find((s) => s.id === stageFilter);

  return (
    <div className={styles.page}>
      {/* Top Bar */}
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <div className={styles.topBarLeft}>
            <Image src="/logo1.svg" alt="Oyster Kode Club" width={32} height={32} />
            <div>
              <div className={styles.breadcrumb}>{event.name}</div>
              <h1 className={styles.pageTitle}>
                {stageFilter === "all"
                  ? "All Applicants & Pipeline"
                  : event.type === "recruitment"
                  ? (stageFilter === "registered"
                      ? "Aptitude & Initial Review"
                      : stageFilter === "aptitude_shortlisted"
                      ? "Interview & Panel Evaluation"
                      : stageFilter === "selected"
                      ? "Selected Candidates"
                      : currentStageConfig?.name || "Candidates")
                  : (currentStageConfig?.name || "Candidates")
                }
              </h1>
            </div>
          </div>
          <button onClick={handleSignOut} className={`btn btn-outline ${styles.signOutBtn}`}>
            Sign out
          </button>
        </div>
      </header>

      {/* Nav */}
      <EventAdminNav eventId={eventId} eventName={event.name} eventType={event.type} />

      <main className={styles.main}>
        <section className={styles.section}>
          <div className={tableStyles.controlsRow}>
            {/* Search */}
            <input
              type="text"
              placeholder="Search candidate name, roll number, department..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={tableStyles.searchInput}
            />

            {/* Filter by stage */}
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className={tableStyles.filterSelect}
            >
              <option value="all">All Stages ({visiblePool.length})</option>
              {event.stages.map((st) => {
                const cnt =
                  st.id === "cancelled"
                    ? visiblePool.filter((r) => isRegistrationCancelled(r)).length
                    : visiblePool.filter((r) => (r.status || event.stages[0]?.id) === st.id).length;
                return (
                  <option key={st.id} value={st.id}>
                    {st.name} ({cnt})
                  </option>
                );
              })}
            </select>

            {/* Filter by cancelled status (Workshops) */}
            {event.type === "workshop" && (
              <select
                value={cancelledFilter}
                onChange={(e) => setCancelledFilter(e.target.value as "all" | "active" | "cancelled")}
                className={tableStyles.filterSelect}
              >
                <option value="all">All Registrations ({visiblePool.length})</option>
                <option value="active">
                  Active Only ({visiblePool.filter((r) => !isRegistrationCancelled(r)).length})
                </option>
                <option value="cancelled">
                  Cancelled Only ({visiblePool.filter((r) => isRegistrationCancelled(r)).length})
                </option>
              </select>
            )}

            {/* Filter by resume status */}
            <select
              value={resumeFilter}
              onChange={(e) => setResumeFilter(e.target.value as any)}
              className={tableStyles.filterSelect}
            >
              <option value="all">All Resumes</option>
              <option value="missing">Missing Resume</option>
              <option value="uploaded">Resume Uploaded</option>
            </select>
            
            {event.razorpayEnabled && (
              <>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.4rem",
                    fontSize: "0.8125rem",
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    padding: "0.35rem 0.65rem",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    background: showIncomplete ? "rgba(245, 166, 35, 0.1)" : "transparent",
                    whiteSpace: "nowrap",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showIncomplete}
                    onChange={(e) => setShowIncomplete(e.target.checked)}
                  />
                  Show Pending/Failed ({registrations.length - confirmedRegistrations.length})
                </label>
                <button
                  type="button"
                  onClick={handleSyncRazorpay}
                  disabled={syncing}
                  className="btn btn-outline"
                  style={{ fontSize: "0.8125rem", whiteSpace: "nowrap" }}
                >
                  {syncing ? "Syncing..." : "🔄 Sync Razorpay"}
                </button>
              </>
            )}
            <button 
              onClick={exportCSV} 
              className="btn btn-outline"
              style={{ fontSize: "0.8125rem", whiteSpace: "nowrap" }}
            >
              Export to CSV
            </button>
          </div>

          {/* Bulk actions bar */}
          {selectedIds.length > 0 && (
            <div
              style={{
                background: "rgba(245, 166, 35, 0.1)",
                border: "1px solid var(--accent)",
                padding: "0.75rem 1rem",
                borderRadius: "var(--radius-md)",
                margin: "1rem 0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "0.75rem",
              }}
            >
              <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--text-primary)" }}>
                {selectedIds.length} candidate{selectedIds.length !== 1 ? "s" : ""} selected
              </span>

              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                {/* 1-Click Shortlist Shortcuts */}
                {event.stages.length > 1 && (
                  <button
                    onClick={() => handleBulkStatusChange(event.stages[1].id)}
                    className="btn btn-sm btn-primary"
                    style={{ fontSize: "0.75rem" }}
                  >
                    Shortlist for {event.stages[1].name}
                  </button>
                )}

                {event.stages.some((s) => s.id === "selected") && (
                  <button
                    onClick={() => handleBulkStatusChange("selected")}
                    className="btn btn-sm btn-outline"
                    style={{ fontSize: "0.75rem", borderColor: "#22c55e", color: "#22c55e" }}
                  >
                    Select Final
                  </button>
                )}

                {event.stages.some((s) => s.id === "rejected") && (
                  <button
                    onClick={() => handleBulkStatusChange("rejected")}
                    className="btn btn-sm btn-outline"
                    style={{ fontSize: "0.75rem", borderColor: "rgba(239, 68, 68, 0.4)", color: "var(--danger)" }}
                  >
                    Reject Selected
                  </button>
                )}

                <select
                  value={targetStage}
                  onChange={(e) => {
                    setTargetStage(e.target.value);
                    if (e.target.value) handleBulkStatusChange(e.target.value);
                  }}
                  style={{
                    padding: "0.375rem 0.75rem",
                    background: "var(--bg)",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)",
                    color: "var(--text-primary)",
                    fontSize: "0.8125rem",
                  }}
                >
                  <option value="">Move to Stage...</option>
                  {event.stages.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>

                <button
                  onClick={() => setSelectedIds([])}
                  className="btn btn-sm btn-outline"
                  style={{ fontSize: "0.75rem" }}
                >
                  Clear Selection
                </button>
              </div>
            </div>
          )}

          {/* Candidates Table */}
          <div className={tableStyles.tableWrapper} style={{ marginTop: "1rem" }}>
            <table className={tableStyles.table}>
              <thead>
                <tr>
                  <th style={{ width: "40px" }}>
                    <input
                      type="checkbox"
                      checked={filtered.length > 0 && selectedIds.length === filtered.length}
                      onChange={() => toggleSelectAll(filtered)}
                    />
                  </th>
                  <th>Candidate</th>
                  <th>Roll / Identifier</th>
                  <th>Attendance</th>
                  {event.type === "workshop" && <th>Cancelled</th>}
                  {event.razorpayEnabled && <th>Payment</th>}
                  <th>Stage Status</th>
                  {event.type !== "workshop" && <th>Assigned Panel</th>}
                  {event.type !== "workshop" && <th>Interviewer Score & Verdict</th>}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={event.type === "workshop" ? 7 : 8} className={tableStyles.emptyState}>
                      No candidate registrations match your filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((reg) => {
                    const candidateId = reg.rollNumber || reg.email;
                    const isSelected = selectedIds.includes(candidateId);
                    const currentStageId = reg.status || event.stages[0]?.id || "registered";
                    const isCancelled = isRegistrationCancelled(reg);

                    // Assigned Panel info
                    const assignedPanelObj = panels.find((p) => p.id === reg.panelId);
                    const panelVerdictObj = reg.panelId ? reg.interviews?.[reg.panelId] : undefined;

                    return (
                      <tr
                        key={candidateId}
                        className={isSelected ? tableStyles.rowSelected : ""}
                        style={isCancelled ? { opacity: 0.72 } : undefined}
                      >
                        <td>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() =>
                              setSelectedIds((prev) =>
                                prev.includes(candidateId)
                                  ? prev.filter((id) => id !== candidateId)
                                  : [...prev, candidateId]
                              )
                            }
                          />
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>{reg.name}</div>
                          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                            {reg.department || "—"} {reg.year ? `(${reg.year})` : ""}
                          </div>
                        </td>
                        <td>
                          <code style={{ fontSize: "0.8125rem" }}>{reg.rollNumber || "N/A"}</code>
                        </td>
                        <td>
                          <button
                            onClick={() => handleTogglePresent(candidateId, reg.present)}
                            className={`btn btn-sm ${reg.present ? "btn-primary" : "btn-outline"}`}
                            style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                          >
                            {reg.present ? "✓ Present" : "Absent"}
                          </button>
                        </td>
                        {event.type === "workshop" && (
                          <td>
                            <button
                              type="button"
                              onClick={() => handleToggleCancelled(reg)}
                              disabled={togglingCancelledId === candidateId}
                              className="btn btn-sm btn-outline"
                              style={{
                                fontSize: "0.75rem",
                                padding: "0.2rem 0.55rem",
                                whiteSpace: "nowrap",
                                borderColor: isCancelled ? "rgba(239, 68, 68, 0.45)" : "var(--border)",
                                background: isCancelled ? "rgba(239, 68, 68, 0.14)" : "transparent",
                                color: isCancelled ? "#ef4444" : "var(--text-secondary)",
                                fontWeight: isCancelled ? 700 : 500,
                              }}
                              title={isCancelled ? "Click to mark registration as active" : "Click to mark registration as cancelled"}
                            >
                              {togglingCancelledId === candidateId
                                ? "Saving..."
                                : isCancelled
                                ? "✕ Cancelled"
                                : "Active"}
                            </button>
                          </td>
                        )}
                        {event.razorpayEnabled && (
                          <td>
                            {reg.paymentStatus === "paid" ? (
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.25rem",
                                  fontSize: "0.75rem",
                                  fontWeight: 700,
                                  padding: "0.2rem 0.5rem",
                                  borderRadius: "999px",
                                  background: "rgba(34, 197, 94, 0.15)",
                                  color: "#22c55e",
                                  border: "1px solid rgba(34, 197, 94, 0.3)",
                                }}
                                title={`Payment ID: ${reg.razorpayPaymentId || "N/A"}`}
                              >
                                ✓ Paid {reg.paymentAmount ? `₹${reg.paymentAmount}` : ""}
                              </span>
                            ) : reg.paymentStatus === "failed" ? (
                              <span
                                style={{
                                  fontSize: "0.75rem",
                                  fontWeight: 600,
                                  padding: "0.2rem 0.5rem",
                                  borderRadius: "999px",
                                  background: "rgba(239, 68, 68, 0.15)",
                                  color: "#ef4444",
                                  border: "1px solid rgba(239, 68, 68, 0.3)",
                                }}
                              >
                                ✕ Failed
                              </span>
                            ) : reg.paymentStatus === "pending" ? (
                              <span
                                style={{
                                  fontSize: "0.75rem",
                                  fontWeight: 600,
                                  padding: "0.2rem 0.5rem",
                                  borderRadius: "999px",
                                  background: "rgba(245, 166, 35, 0.15)",
                                  color: "#f5a623",
                                  border: "1px solid rgba(245, 166, 35, 0.3)",
                                }}
                              >
                                ⏳ Pending
                              </span>
                            ) : (
                              <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Free</span>
                            )}
                          </td>
                        )}
                        <td>
                          <select
                            value={currentStageId}
                            onChange={(e) => handleSingleStatusChange(candidateId, e.target.value)}
                            style={{
                              padding: "0.25rem 0.5rem",
                              background: "var(--surface)",
                              border: "1px solid var(--border)",
                              borderRadius: "var(--radius-sm)",
                              color: "var(--text-primary)",
                              fontSize: "0.8125rem",
                            }}
                          >
                            {event.stages.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        {event.type !== "workshop" && (
                          <td>
                            {/* Panel Assignment Dropdown */}
                            <select
                              value={reg.panelId || ""}
                              onChange={(e) => handleAssignPanel(reg.rollNumber, e.target.value)}
                              disabled={assigningRn === reg.rollNumber}
                              style={{
                                padding: "0.25rem 0.5rem",
                                background: reg.panelId ? "rgba(245, 166, 35, 0.1)" : "var(--surface)",
                                border: `1px solid ${reg.panelId ? "var(--accent)" : "var(--border)"}`,
                                borderRadius: "var(--radius-sm)",
                                color: "var(--text-primary)",
                                fontSize: "0.8125rem",
                              }}
                            >
                              <option value="">Unassigned Panel</option>
                              {panels.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </td>
                        )}
                        {event.type !== "workshop" && (
                          <td>
                            {/* Verdict & Notes */}
                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                              <VerdictBadge verdict={panelVerdictObj?.verdict} />
                              {panelVerdictObj?.notes && (
                                <button
                                  onClick={() =>
                                    setNotesModal({
                                      name: reg.name,
                                      rollNumber: reg.rollNumber,
                                      panelName: assignedPanelObj?.name || "Panel",
                                      verdict: panelVerdictObj?.verdict,
                                      notes: panelVerdictObj.notes,
                                    })
                                  }
                                  className="btn btn-sm btn-outline"
                                  style={{ fontSize: "0.7rem", padding: "0.15rem 0.4rem" }}
                                >
                                  📝 Notes
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                        <td>
                          <button
                            onClick={() => setViewCandidate(reg)}
                            className="btn btn-sm btn-outline"
                            style={{ fontSize: "0.75rem" }}
                          >
                            Form Details
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Interviewer Notes Modal */}
      {notesModal && (
        <div className={styles.modalOverlay} onClick={() => setNotesModal(null)}>
          <div className={styles.modalContent} style={{ maxWidth: "500px" }} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>Interviewer Notes</h3>
                <p style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
                  {notesModal.name} ({notesModal.rollNumber}) — {notesModal.panelName}
                </p>
              </div>
              <button
                onClick={() => setNotesModal(null)}
                style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: "1.25rem", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: "1rem", background: "var(--bg)", borderRadius: "var(--radius-md)", border: "1px solid var(--border)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.75rem" }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
                  Verdict
                </span>
                <VerdictBadge verdict={notesModal.verdict} />
              </div>
              <div style={{ fontSize: "0.9375rem", color: "var(--text-primary)", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
                {notesModal.notes || "No additional notes provided by interviewer."}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button onClick={() => setNotesModal(null)} className="btn btn-primary">
                Close Notes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Candidate Details Modal */}
      {viewCandidate && (
        <div className={styles.modalOverlay} onClick={() => setViewCandidate(null)}>
          <div className={styles.modalContent} style={{ maxWidth: "640px" }} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>{viewCandidate.name}</h3>
                <p style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
                  {viewCandidate.rollNumber} | {viewCandidate.email}
                </p>
              </div>
              <button
                onClick={() => setViewCandidate(null)}
                style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: "1.25rem", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "1rem", maxHeight: "60vh", overflowY: "auto" }}>
              {/* Dynamic form responses */}
              {event.formSchema.map((field) => {
                const val = viewCandidate.formData
                  ? viewCandidate.formData[field.id]
                  : (viewCandidate as any)[field.id];

                if (field.type === "file" && typeof val === "string" && val.includes("http")) {
                  return (
                    <div
                      key={field.id}
                      style={{
                        background: "var(--bg)",
                        padding: "0.75rem 1rem",
                        borderRadius: "var(--radius-md)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase" }}>
                        {field.label}
                      </div>
                      <a href={val} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline" style={{ marginTop: "0.5rem", display: "inline-block" }}>
                        View PDF Document
                      </a>
                    </div>
                  );
                }

                return (
                  <div
                    key={field.id}
                    style={{
                      background: "var(--bg)",
                      padding: "0.75rem 1rem",
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase" }}>
                      {field.label}
                    </div>
                    <div style={{ fontSize: "0.9375rem", color: "var(--text-primary)", marginTop: "0.25rem" }}>
                      {val === true ? "Yes" : val === false ? "No" : String(val || "N/A")}
                    </div>
                  </div>
                );
              })}
              
              {/* Fallback for resumeUrl if it exists but is not mapped in schema */}
              {viewCandidate.resumeUrl && !event.formSchema.some(f => f.type === "file") && (
                <div
                  style={{
                    background: "var(--bg)",
                    padding: "0.75rem 1rem",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase" }}>
                    Resume
                  </div>
                  <a href={viewCandidate.resumeUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline" style={{ marginTop: "0.5rem", display: "inline-block" }}>
                    View Resume PDF
                  </a>
                </div>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", marginTop: "1rem" }}>
              <div>
                {(viewCandidate.paymentStatus === "pending" || viewCandidate.paymentStatus === "failed") && (
                  <button
                    type="button"
                    onClick={() => handleMarkPaid(viewCandidate)}
                    disabled={markingPaidId === (viewCandidate.rollNumber || viewCandidate.email)}
                    className="btn btn-outline"
                    style={{ borderColor: "rgba(34, 197, 94, 0.5)", color: "#22c55e" }}
                  >
                    {markingPaidId === (viewCandidate.rollNumber || viewCandidate.email)
                      ? "Updating..."
                      : "✓ Mark as Paid"}
                  </button>
                )}
              </div>
              <button onClick={() => setViewCandidate(null)} className="btn btn-primary">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
