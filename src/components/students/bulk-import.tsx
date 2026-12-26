"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  buildImportErrorCsv,
  buildSampleCsv,
  buildTemplateCsv,
  importFields,
  parseCsv,
  suggestMapping,
  validateCsvRows,
  type BatchOption,
  type ColumnMapping,
  type ImportFieldKey,
  type StudentDraft,
  type StudentRecord,
} from "@/lib/student-types";
import {
  checkBulkBatchCapacity,
  type BatchRecord,
  type ClassProgram,
} from "@/lib/classes-types";

type Props = {
  batches: BatchOption[];
  batchRecords?: BatchRecord[];
  classRecords?: ClassProgram[];
  existingStudents: StudentRecord[];
  activeCount: number;
  planLimit: number;
  onImport: (drafts: StudentDraft[]) => number;
  onClose: () => void;
};

function downloadCsv(filename: string, content: string) {
  const blob = new Blob(["\uFEFF" + content], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BulkImportDialog({
  batches,
  batchRecords,
  classRecords,
  existingStudents,
  activeCount,
  planLimit,
  onImport,
  onClose,
}: Props) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [acknowledgePartial, setAcknowledgePartial] = useState(false);
  const [filterView, setFilterView] = useState<"all" | "ready" | "issues">(
    "all",
  );
  const [uploadError, setUploadError] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function ingestCsv(name: string, text: string) {
    setUploadError("");
    const parsed = parseCsv(text);
    if (parsed.length < 2) {
      setUploadError(
        "The file needs a header row and at least one student row.",
      );
      return;
    }
    if (parsed.length > 501) {
      setUploadError("Prototype preview supports up to 500 rows per file.");
      return;
    }
    setFileName(name);
    setHeaders(parsed[0]);
    setDataRows(parsed.slice(1));
    setMapping(suggestMapping(parsed[0]));
    setAcknowledgePartial(false);
    setStep(2);
  }

  function handleFile(file?: File) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type && !file.type.includes("csv")) {
      setUploadError(
        "This prototype parses CSV files directly. Save Excel (.xlsx) sheets as CSV to preview.",
      );
      return;
    }
    if (file.size > 1024 * 1024) {
      setUploadError("Choose a CSV file smaller than 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        ingestCsv(file.name, reader.result);
      }
    };
    reader.onerror = () => setUploadError("Couldn’t read the selected file.");
    reader.readAsText(file);
  }

  const missingRequired = importFields.filter(
    (f) => f.required && mapping[f.key] === undefined,
  );
  const requiredMapped = missingRequired.length === 0;

  const validated = useMemo(
    () =>
      step >= 3
        ? validateCsvRows(dataRows, mapping, batches, existingStudents)
        : [],
    [step, dataRows, mapping, batches, existingStudents],
  );

  const readyRows = validated.filter(
    (r) => !r.errors.length && (!r.exactDuplicate || !skipDuplicates),
  );
  const errorRows = validated.filter((r) => r.errors.length > 0);
  const dupRows = validated.filter((r) => !r.errors.length && r.exactDuplicate);
  const sharedMobileRows = validated.filter(
    (r) => !r.errors.length && !r.exactDuplicate && Boolean(r.sharedMobileWith),
  );
  const seatsLeft = Math.max(0, planLimit - activeCount);
  const projectedTotal = activeCount + readyRows.length;
  const capacityCheck = useMemo(
    () =>
      checkBulkBatchCapacity(
        readyRows.map((r) => r.draft.batch_id),
        batchRecords ?? [],
        classRecords ?? [],
        existingStudents,
        activeCount,
        planLimit,
      ),
    [
      readyRows,
      batchRecords,
      classRecords,
      existingStudents,
      activeCount,
      planLimit,
    ],
  );
  const exceedsCapacity = capacityCheck.exceedsPlanLimit;
  const hasBatchOverflow = capacityCheck.batchOverflows.length > 0;
  const needsPartialAck = errorRows.length > 0;
  const canConfirmImport =
    readyRows.length > 0 &&
    !exceedsCapacity &&
    !hasBatchOverflow &&
    (!needsPartialAck || acknowledgePartial);

  const visibleRows = validated.filter((r) => {
    if (filterView === "ready") {
      return !r.errors.length && (!r.exactDuplicate || !skipDuplicates);
    }
    if (filterView === "issues") {
      return r.errors.length > 0 || r.exactDuplicate;
    }
    return true;
  });

  function updateMapping(key: ImportFieldKey, value: string) {
    setMapping((prev) => {
      const next = { ...prev };
      if (value === "") delete next[key];
      else next[key] = Number(value);
      return next;
    });
  }

  function confirmImport() {
    if (!canConfirmImport) return;
    const count = onImport(readyRows.map((r) => r.draft));
    setImportedCount(count);
    setStep(4);
  }

  return (
    <div
      className="sm-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sm-drawer sm-drawer--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
      >
        <div className="sm-drawer-head">
          <button
            type="button"
            className="sm-icon-btn sm-mobile-back"
            aria-label="Back to students"
            onClick={onClose}
          >
            <ArrowLeft size={20} />
          </button>
          <div className="sm-drawer-title-wrap">
            <h2 id="import-title">Bulk import students</h2>
            <span className="sm-drawer-sub">Simulated preview · CSV</span>
          </div>
          <button
            type="button"
            className="sm-icon-btn sm-desktop-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="sm-drawer-body">
          {step < 4 && (
            <ol className="sm-import-steps" aria-label="Import steps">
              {[
                [1, "Upload"],
                [2, "Map columns"],
                [3, "Review & import"],
              ].map(([n, label]) => (
                <li
                  key={n}
                  className={
                    step === n ? "is-active" : step > Number(n) ? "is-done" : ""
                  }
                >
                  <span>{n}</span>
                  {label}
                </li>
              ))}
            </ol>
          )}

          {step === 1 && (
            <div className="sm-import-upload">
              <div
                className="sm-dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFile(e.dataTransfer.files?.[0]);
                }}
              >
                <span className="sm-dropzone-icon">
                  <FileSpreadsheet size={28} />
                </span>
                <h3>Upload your student list</h3>
                <p>
                  Drop a <strong>.csv</strong> file exported from Excel or
                  Google Sheets. Nothing leaves your browser.
                </p>
                <div className="sm-dropzone-actions">
                  <button
                    type="button"
                    className="sm-btn sm-btn--primary"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Upload size={16} /> Choose CSV file
                  </button>
                  <button
                    type="button"
                    className="sm-btn sm-btn--secondary"
                    onClick={() =>
                      ingestCsv("sample-admissions.csv", buildSampleCsv())
                    }
                  >
                    Try sample CSV
                  </button>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  onChange={(e) => {
                    handleFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>

              {uploadError && (
                <div className="sm-banner sm-banner--danger" role="alert">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>Unable to parse file</strong>
                    <p>{uploadError}</p>
                  </div>
                </div>
              )}

              <div className="sm-template-card">
                <div>
                  <strong>Need a ready spreadsheet template?</strong>
                  <p>
                    Includes required fields and optional admission/guardian
                    columns. Shared guardian mobiles are allowed.
                  </p>
                </div>
                <button
                  type="button"
                  className="sm-btn sm-btn--secondary"
                  onClick={() =>
                    downloadCsv(
                      "myfeedesk-student-template.csv",
                      buildTemplateCsv(),
                    )
                  }
                >
                  <Download size={16} /> Download template
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="sm-import-map">
              <div className="sm-file-chip">
                <FileSpreadsheet size={18} />
                <strong>{fileName}</strong>
                <span>{dataRows.length} rows detected</span>
                <button
                  type="button"
                  className="sm-text-btn"
                  onClick={() => setStep(1)}
                >
                  Change file
                </button>
              </div>

              <p className="sm-map-intro">
                Match your CSV columns to MyFeeDesk fields. Required fields are
                marked with <span className="sm-req">*</span>.
              </p>

              <div className="sm-map-table-wrap">
                <table className="sm-map-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>CSV column</th>
                      <th>Sample value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importFields.map((field) => {
                      const colIdx = mapping[field.key];
                      const sample =
                        colIdx !== undefined
                          ? dataRows[0]?.[colIdx] || "—"
                          : "—";
                      return (
                        <tr key={field.key}>
                          <td>
                            <strong>{field.label}</strong>
                            {field.required && (
                              <span aria-hidden="true" className="sm-req">
                                {" "}
                                *
                              </span>
                            )}
                          </td>
                          <td>
                            <select
                              aria-label={`Column for ${field.label}`}
                              value={colIdx === undefined ? "" : String(colIdx)}
                              onChange={(e) =>
                                updateMapping(field.key, e.target.value)
                              }
                            >
                              <option value="">
                                {field.required
                                  ? "Select column…"
                                  : "Skip field"}
                              </option>
                              {headers.map((h, i) => (
                                <option key={i} value={String(i)}>
                                  {h || `Column ${i + 1}`}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="sm-sample-cell">{sample}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {!requiredMapped && (
                <div className="sm-banner sm-banner--warning" role="alert">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>Required columns missing</strong>
                    <p>
                      Map: {missingRequired.map((f) => f.label).join(", ")}.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="sm-import-review">
              <div className="sm-import-stats">
                <div className="sm-import-stat is-ready">
                  <strong>{readyRows.length}</strong>
                  <span>Ready to import</span>
                </div>
                <div className="sm-import-stat is-sibling">
                  <strong>{sharedMobileRows.length}</strong>
                  <span>Shared mobile</span>
                </div>
                <div className="sm-import-stat is-dup">
                  <strong>{dupRows.length}</strong>
                  <span>Duplicates</span>
                </div>
                <div className="sm-import-stat is-err">
                  <strong>{errorRows.length}</strong>
                  <span>Errors</span>
                </div>
              </div>

              <div
                className={
                  "sm-banner " +
                  (exceedsCapacity ? "sm-banner--danger" : "sm-banner--info")
                }
                role={exceedsCapacity ? "alert" : "status"}
              >
                {exceedsCapacity ? (
                  <AlertTriangle size={18} />
                ) : (
                  <Users size={18} />
                )}
                <div>
                  <strong>
                    Capacity impact: {activeCount} → {projectedTotal} /{" "}
                    {planLimit} active students
                  </strong>
                  <p>
                    {exceedsCapacity
                      ? `Exceeds institute plan limit by ${projectedTotal - planLimit} seat(s). Only ${seatsLeft} place(s) are currently available.`
                      : `${planLimit - projectedTotal} institute plan place(s) will remain available after import.`}
                  </p>
                </div>
              </div>

              {hasBatchOverflow && (
                <div className="sm-banner sm-banner--danger" role="alert">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>Batch capacity exceeded</strong>
                    <p>
                      {capacityCheck.batchOverflows
                        .map(
                          (o) =>
                            `${o.batchLabel}: ${o.current} enrolled + ${o.adding} importing = ${o.current + o.adding}/${o.capacity} (over by ${o.overflow})`,
                        )
                        .join(" · ")}
                      . Increase batch capacity or reassign rows before
                      importing.
                    </p>
                  </div>
                </div>
              )}

              {needsPartialAck && (
                <div className="sm-banner sm-banner--warning" role="alert">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>
                      {errorRows.length} row{errorRows.length === 1 ? "" : "s"}{" "}
                      contain errors — no partial import without confirmation
                    </strong>
                    <p>
                      Download the error report to fix them in Excel, or confirm
                      below to explicitly skip invalid rows.
                    </p>
                    <label className="sm-confirm-check">
                      <input
                        type="checkbox"
                        checked={acknowledgePartial}
                        onChange={(e) =>
                          setAcknowledgePartial(e.target.checked)
                        }
                      />
                      <span>
                        Skip {errorRows.length} error row
                        {errorRows.length === 1 ? "" : "s"} and import only{" "}
                        {readyRows.length} valid row
                        {readyRows.length === 1 ? "" : "s"}
                      </span>
                    </label>
                  </div>
                </div>
              )}

              <div className="sm-review-controls">
                <div
                  className="sm-pill-tabs"
                  role="group"
                  aria-label="Filter import rows"
                >
                  {(
                    [
                      ["all", `All (${validated.length})`],
                      ["ready", `Ready (${readyRows.length})`],
                      [
                        "issues",
                        `Issues (${errorRows.length + dupRows.length})`,
                      ],
                    ] as const
                  ).map(([id, text]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={filterView === id}
                      onClick={() => setFilterView(id)}
                    >
                      {text}
                    </button>
                  ))}
                </div>

                <div className="sm-review-right">
                  {dupRows.length > 0 && (
                    <label className="sm-confirm-check sm-skip-dup">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                      />
                      <span>Skip duplicates ({dupRows.length})</span>
                    </label>
                  )}

                  {(errorRows.length > 0 || dupRows.length > 0) && (
                    <button
                      type="button"
                      className="sm-text-btn"
                      onClick={() =>
                        downloadCsv(
                          "myfeedesk-import-issues.csv",
                          buildImportErrorCsv(validated),
                        )
                      }
                    >
                      <Download size={14} /> Error report
                    </button>
                  )}
                </div>
              </div>

              <div className="sm-import-list">
                {visibleRows.map((row) => {
                  const hasErr = row.errors.length > 0;
                  const skipped =
                    !hasErr && row.exactDuplicate && skipDuplicates;
                  return (
                    <div
                      key={row.rowNumber}
                      className={
                        "sm-import-row " +
                        (hasErr
                          ? "is-error"
                          : row.exactDuplicate
                            ? "is-dup"
                            : "is-ok")
                      }
                    >
                      <div className="sm-import-row-head">
                        <span className="sm-row-num">Row {row.rowNumber}</span>
                        <strong>{row.draft.name || "(No name)"}</strong>
                        <span className="sm-import-badge">
                          {hasErr
                            ? "Error"
                            : skipped
                              ? row.duplicateSource === "file"
                                ? "In-file duplicate · Skipped"
                                : "Duplicate · Skipped"
                              : row.exactDuplicate
                                ? "Duplicate · Include"
                                : row.sharedMobileWith
                                  ? "Shared mobile · Ready"
                                  : "Ready"}
                        </span>
                      </div>
                      <p className="sm-import-row-meta">
                        {row.draft.guardian_name || "—"} ·{" "}
                        {row.draft.mobile || "—"} ·{" "}
                        {row.batchMatchedLabel || "No batch match"}
                      </p>
                      {hasErr && (
                        <ul className="sm-import-errors">
                          {row.errors.map((err, idx) => (
                            <li key={idx}>{err}</li>
                          ))}
                        </ul>
                      )}
                      {!hasErr && row.duplicateReason && (
                        <p className="sm-import-note sm-import-note--warn">
                          {row.duplicateReason}
                        </p>
                      )}
                      {!hasErr &&
                        !row.exactDuplicate &&
                        row.sharedMobileWith && (
                          <p className="sm-import-note">
                            Shares mobile with {row.sharedMobileWith}. Multiple
                            students per family mobile are allowed.
                          </p>
                        )}
                    </div>
                  );
                })}
                {!visibleRows.length && (
                  <p className="sm-empty-inline">
                    No rows match this filter view.
                  </p>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="sm-import-done">
              <span className="sm-done-icon">
                <CheckCircle2 size={42} />
              </span>
              <h3>
                {importedCount} student{importedCount === 1 ? "" : "s"} added
              </h3>
              <p>
                Added to the in-memory prototype directory with permanent
                system-assigned IDs. Reloading resets all simulated data.
              </p>
              <button
                type="button"
                className="sm-btn sm-btn--primary"
                onClick={onClose}
              >
                Back to student directory
              </button>
            </div>
          )}
        </div>

        {step < 4 && (
          <div className="sm-drawer-foot">
            {step > 1 ? (
              <button
                type="button"
                className="sm-btn sm-btn--secondary"
                onClick={() => setStep((step - 1) as 1 | 2)}
              >
                Back
              </button>
            ) : (
              <button
                type="button"
                className="sm-btn sm-btn--secondary"
                onClick={onClose}
              >
                Cancel
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                className="sm-btn sm-btn--primary"
                disabled={!requiredMapped}
                onClick={() => {
                  setAcknowledgePartial(false);
                  setStep(3);
                }}
              >
                Validate rows
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                className="sm-btn sm-btn--primary"
                disabled={!canConfirmImport}
                onClick={confirmImport}
              >
                Import {readyRows.length} student
                {readyRows.length === 1 ? "" : "s"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
