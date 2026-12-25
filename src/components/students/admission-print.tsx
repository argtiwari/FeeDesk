"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  effectiveWhatsAppNumber,
  formatDateIN,
  formatIndianMobile,
  type BatchOption,
  type InstituteProfile,
  type StudentRecord,
} from "@/lib/student-types";

type Props = {
  institute: InstituteProfile;
  student: StudentRecord;
  batch?: BatchOption;
  onClose: () => void;
};

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25] as const;

export function AdmissionPrintView({
  institute,
  student,
  batch,
  onClose,
}: Props) {
  const [zoom, setZoom] = useState<number>(1);
  const [autoFit, setAutoFit] = useState(true);

  useEffect(() => {
    const computeFit = () => {
      if (window.innerWidth < 830) {
        const fit = Math.max(0.4, Math.min(1, (window.innerWidth - 28) / 794));
        setZoom(Number(fit.toFixed(2)));
        setAutoFit(true);
      } else {
        setZoom(1);
        setAutoFit(false);
      }
    };
    computeFit();
    window.addEventListener("resize", computeFit);
    return () => window.removeEventListener("resize", computeFit);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const waNumber = effectiveWhatsAppNumber(student);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="sm-print-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Printable admission form for ${student.name}`}
    >
      {/* Non-printing action & zoom toolbar */}
      <div className="sm-print-bar">
        <div>
          <strong>Admission Form Preview</strong>
          <span>A4 Print / Save as PDF</span>
        </div>

        <div className="sm-print-zoom" role="group" aria-label="Preview zoom">
          <button
            type="button"
            className="sm-zoom-btn"
            aria-label="Zoom out"
            disabled={zoom <= 0.4}
            onClick={() => {
              setAutoFit(false);
              const next = [...ZOOM_STEPS]
                .reverse()
                .find((z) => z < zoom - 0.02);
              setZoom(next ?? 0.4);
            }}
          >
            <ZoomOut size={16} />
          </button>
          <span className="sm-zoom-pct">
            {autoFit ? `Fit (${Math.round(zoom * 100)}%)` : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            className="sm-zoom-btn"
            aria-label="Zoom in"
            disabled={zoom >= 1.25}
            onClick={() => {
              setAutoFit(false);
              const next = ZOOM_STEPS.find((z) => z > zoom + 0.02);
              setZoom(next ?? 1.25);
            }}
          >
            <ZoomIn size={16} />
          </button>
        </div>

        <div className="sm-print-bar-actions">
          <button
            type="button"
            className="sm-btn sm-btn--primary"
            onClick={() => window.print()}
          >
            <Printer size={16} /> Print / Save PDF
          </button>
          <button
            type="button"
            className="sm-btn sm-btn--secondary"
            onClick={onClose}
          >
            <X size={16} /> Close
          </button>
        </div>
      </div>

      {/* Scrollable, scaled A4 Preview Stage */}
      <div className="sm-print-stage">
        <div
          className="sm-print-scale-wrap"
          style={{ width: zoom < 1 ? `${Math.round(794 * zoom)}px` : undefined }}
        >
          <article
            className="sm-a4-sheet"
            style={{
              width: "794px",
              transform: zoom !== 1 ? `scale(${zoom})` : undefined,
              transformOrigin: "top left",
            }}
          >
            <header className="sm-a4-header">
              <div className="sm-a4-brand">
                {/* Exact original repository institute logo */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={institute.logo}
                  alt=""
                  width={52}
                  height={52}
                  className="sm-a4-logo"
                />
                <div>
                  <h1>{institute.name}</h1>
                  <p>{institute.address}</p>
                  <p>
                    Phone: +91 {institute.phone} · Email: {institute.email}
                  </p>
                </div>
              </div>
              <div className="sm-a4-meta">
                <span className="sm-a4-doc-title">ADMISSION FORM</span>
                <p>
                  Session: <strong>{batch?.sessionName ?? institute.session}</strong>
                </p>
                <p>
                  Status:{" "}
                  <strong>{student.active ? "Active" : "Inactive"}</strong>
                </p>
              </div>
            </header>

            {/* Top identifiers + passport photo (no duplicate personal fields) */}
            <div className="sm-a4-top-row">
              <table className="sm-a4-summary-table">
                <tbody>
                  <tr>
                    <th>Permanent Student ID</th>
                    <td className="sm-mono">{student.student_id}</td>
                  </tr>
                  <tr>
                    <th>Admission Number</th>
                    <td>{student.admission_number || "—"}</td>
                  </tr>
                  <tr>
                    <th>Admission Date</th>
                    <td>{formatDateIN(student.admitted_on)}</td>
                  </tr>
                  <tr>
                    <th>Class / Batch</th>
                    <td>
                      {batch?.className ? `${batch.className} — ` : ""}
                      {batch?.label ?? "—"}
                    </td>
                  </tr>
                  <tr>
                    <th>Roll Number</th>
                    <td>{student.roll_number || "—"}</td>
                  </tr>
                </tbody>
              </table>

              <div className="sm-a4-photo-box">
                {student.photo_url ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={student.photo_url} alt={student.name} />
                ) : (
                  <span>
                    Affix recent
                    <br />
                    passport photo
                  </span>
                )}
              </div>
            </div>

            <section className="sm-a4-section">
              <h2>1. Student Information</h2>
              <table className="sm-a4-grid-table">
                <tbody>
                  <tr>
                    <th>Full Name</th>
                    <td colSpan={3}>{student.name}</td>
                  </tr>
                  <tr>
                    <th>Date of Birth</th>
                    <td>
                      {student.date_of_birth
                        ? formatDateIN(student.date_of_birth)
                        : "—"}
                    </td>
                    <th>Gender</th>
                    <td>{student.gender || "—"}</td>
                  </tr>
                  <tr>
                    <th>Previous School / Institute</th>
                    <td colSpan={3}>{student.previous_school || "—"}</td>
                  </tr>
                </tbody>
              </table>
            </section>

            <section className="sm-a4-section">
              <h2>2. Parent / Guardian &amp; Contact Details</h2>
              <table className="sm-a4-grid-table">
                <tbody>
                  <tr>
                    <th>Guardian Name</th>
                    <td>{student.guardian_name}</td>
                    <th>Relationship</th>
                    <td>{student.guardian_relation || "—"}</td>
                  </tr>
                  <tr>
                    <th>Father’s Name</th>
                    <td>{student.father_name || "—"}</td>
                    <th>Mother’s Name</th>
                    <td>{student.mother_name || "—"}</td>
                  </tr>
                  <tr>
                    <th>Primary Mobile</th>
                    <td>+91 {formatIndianMobile(student.mobile)}</td>
                    <th>Alternate Mobile</th>
                    <td>
                      {student.alternate_mobile
                        ? `+91 ${formatIndianMobile(student.alternate_mobile)}`
                        : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th>WhatsApp Number</th>
                    <td colSpan={3}>
                      {waNumber
                        ? `+91 ${formatIndianMobile(waNumber)}${student.whatsapp_same !== false ? " (Same as primary)" : ""}`
                        : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th>Residential Address</th>
                    <td colSpan={3}>{student.address || "—"}</td>
                  </tr>
                </tbody>
              </table>
            </section>

            <section className="sm-a4-section">
              <h2>3. Remarks &amp; Document Checklist</h2>
              <div className="sm-a4-remarks">
                <strong>Remarks:</strong> {student.remarks || "None recorded."}
              </div>
              <div className="sm-a4-checklist">
                {[
                  "Passport-size photograph",
                  "Birth certificate / age proof",
                  "Guardian ID proof",
                  "Previous school / transfer note",
                  "Medical / fitness declaration",
                  "Signed admission copy",
                ].map((doc) => (
                  <div key={doc} className="sm-a4-check-item">
                    <span aria-hidden="true" className="sm-a4-box" />
                    <span>{doc}</span>
                  </div>
                ))}
              </div>
            </section>

            {!student.active && (
              <section className="sm-a4-section">
                <div className="sm-a4-inactive-note">
                  <strong>Enrollment status: Inactive</strong> since{" "}
                  {formatDateIN(student.deactivated_on)} — Reason:{" "}
                  {student.deactivation_reason || "Not specified"}.
                </div>
              </section>
            )}

            <section className="sm-a4-declaration">
              <p>
                I hereby declare that the details provided above are accurate to
                the best of my knowledge and agree to abide by the rules and
                policies of {institute.name}.
              </p>
            </section>

            <div className="sm-a4-signatures sm-a4-signatures--three">
              <div className="sm-a4-sig-box">
                <div className="sm-a4-sig-line" />
                <strong>Parent / Guardian</strong>
                <span>Date: _______________</span>
              </div>
              <div className="sm-a4-sig-box">
                <div className="sm-a4-sig-line" />
                <strong>Receiving Staff</strong>
                <span>Name &amp; Date</span>
              </div>
              <div className="sm-a4-sig-box">
                <div className="sm-a4-sig-line" />
                <strong>Authorized Signatory</strong>
                <span>{institute.name}</span>
              </div>
            </div>

            <footer className="sm-a4-footer">
              <span className="sm-a4-powered">
                {/* Exact original MyFeeDesk folded blue M logo */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/symbol.svg" alt="" width={18} height={14} />
                Powered by <strong>MyFeeDesk</strong>
              </span>
              <span>Prototype admission form · Fictional data only</span>
            </footer>
          </article>
        </div>
      </div>
    </div>,
    document.body,
  );
}
