// Typed client for the Bitewing backend. Every state-changing call carries the custom header
// the server requires (it blocks cross-site requests), and errors come back as readable messages.

export type Box = [number, number, number, number]; // x1, y1, x2, y2 as fractions of the image
export type Status = "pending" | "confirmed" | "rejected";
export type Urgency = "emergency" | "urgent" | "soon" | "routine";
export type RequestStatus = "new" | "contacted" | "booked" | "closed";

export interface User { id: number; username: string; display_name: string }
export interface PatientRow { id: number; name: string; birth_year: number | null; phone: string | null; created_at: number; study_count: number }
export interface Patient extends Omit<PatientRow, "study_count"> { studies: { id: number; created_at: number }[] }
export interface Tooth { fdi: number; conf: number; box: Box }
export interface Finding { id: number; label: string; conf: number; box: Box; fdi: number | null; status: Status; cls?: number }
export interface Study {
  id: number; patient_id: number; image_file: string; width: number; height: number;
  teeth: Tooth[]; findings: Finding[]; report: string[]; created_at: number;
}
export interface PhotoFinding { label: string; plain: string; conf: number; box: Box; polygon?: [number, number][] | null }
export interface Symptoms { pain: number; swelling: "none" | "gum" | "face"; fever: boolean; trauma: boolean; bleeding: boolean; breathing: boolean }
export interface TriageRequest {
  id: number; name: string; phone: string; image_file: string | null; symptoms: Symptoms; findings: PhotoFinding[];
  urgency: Urgency; reasons: string[]; status: RequestStatus; created_at: number;
}
export interface TriageResult { ref: number; urgency: Urgency; reasons: string[]; findings: PhotoFinding[]; photo_checked: boolean }
export interface Summary {
  open_by_urgency: Partial<Record<Urgency, number>>;
  new_requests: number;
  studies: { study_id: number; patient_id: number; patient_name: string; created_at: number; image_file: string; total: number; pending: number; confirmed: number }[];
  findings_by_label: Record<string, number>;
  request_times: number[];
  patient_count: number;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "bitewing" };
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }
  const res = await fetch(path, { method: opts.method ?? "GET", headers, body, credentials: "same-origin" });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    const detail = data?.detail;
    const message = typeof detail === "string" ? detail
      : Array.isArray(detail) ? "Some details aren't valid. Check them and try again."
      : `The server returned an error (${res.status}).`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export const imageUrl = (file: string) => `/api/images/${file}`;

/** What tools/report.py measured for one model on images it was not trained on. Rates are 0..1 or null when undefined. */
export interface ClassScore { name: string; support: number; ap50: number | null; ap50_ci: [number, number] | null; precision: number | null; recall: number | null; f1: number | null; tp: number; fp: number; fn: number }
export interface ModelScore {
  title: string; source: string; license: string; url: string; also?: { source: string; note: string; url: string }; split: "test" | "val"; held_out: boolean; images: number;
  splits: { train: number; val: number; test: number }; conf: number; map50: number; map50_ci: [number, number] | null; ms_per_image: number | null;
  overall: { precision: number | null; recall: number | null; f1: number | null; tp: number; fp: number; fn: number };
  classes: ClassScore[]; sweep: { t: number; precision: number | null; recall: number | null; f1: number | null }[];
  confusion: { labels: string[]; matrix: number[][] };
}
export interface ModelReport { generated_at?: string; device?: string; iou?: number; models: Partial<Record<"teeth" | "findings" | "photo", ModelScore>> }
