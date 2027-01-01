"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarClock, CircleCheck } from "lucide-react";
import { openInterviewBooking } from "@/components/practice-island";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, request } from "@/lib/account";

type Resume = {
  skills: string[];
  projects: { name: string; technologies: string[] }[];
  education: { degree: string | null; branch: string | null };
};
type Job = {
  title: string | null;
  required_skills: string[];
  preferred_skills: string[];
  responsibilities: string[];
  experience: string[];
  education: string[];
};
const area = "w-full rounded-xl border p-3 text-sm";
const input =
  "block w-full rounded-xl border border-dashed bg-background p-3 text-sm file:cursor-pointer file:bg-card file:mr-3 file:rounded-lg file:border file:px-3 file:py-2";

export function Analyzer() {
  const [mode, setMode] = useState<"resume" | "job">("resume");
  const [file, setFile] = useState<File | null>(null);
  const [resumeId, setResumeId] = useState("");
  const [review, setReview] = useState("");
  const [jobText, setJobText] = useState("");
  const [resume, setResume] = useState<Resume | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selectedNewResume = useRef(false);
  const result = mode === "resume" ? resume : job;
  const complete = !!result && !busy && !error;
  useEffect(() => {
    let active = true;
    request<Resume>("/resume/profile")
      .then((value) => {
        if (active && !selectedNewResume.current) setResume(value);
      })
      .catch((err) => {
        if (
          active &&
          !selectedNewResume.current &&
          !(err instanceof ApiError && err.status === 404)
        )
          setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      if (file) form.append("file", file);
      if (mode === "job") {
        if (!file) form.append("text", jobText);
        setJob(await request<Job>("/jd/analyze", "POST", form));
      } else if (!resumeId) {
        const data = await request<{ resume_id: string; text: string }>(
          "/resume/upload",
          "POST",
          form,
        );
        setResumeId(data.resume_id);
        setReview(data.text);
        setResume(null);
      } else {
        setResume(
          await request<Resume>("/resume/analyze", "POST", {
            resume_id: resumeId,
            text: review,
          }),
        );
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="analyzer" className="panel scroll-mt-5 space-y-5">
      <h2 className="panel-title">Resume and job analyzer</h2>
      <div className="flex flex-wrap gap-2">
        {(["resume", "job"] as const).map((kind) => (
          <Button
            key={kind}
            disabled={busy}
            variant={kind === mode ? "default" : "outline"}
            aria-pressed={kind === mode}
            onClick={() => {
              setMode(kind);
              setFile(null);
              setError("");
            }}
          >
            {kind === "resume" ? "Resume" : "Job description"}
          </Button>
        ))}
      </div>
      <div className={complete ? "grid items-start gap-5 lg:grid-cols-2" : ""}>
        <div className="min-w-0 space-y-4">
          <fieldset
            key={mode}
            disabled={busy}
            className="enter min-w-0 space-y-4"
          >
            <label className="block space-y-2 text-sm font-medium">
              <span>
                {mode === "resume"
                  ? "Resume PDF"
                  : "Job description PDF (optional)"}
              </span>
              <input
                key={mode}
                className={input}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  if (mode === "resume") {
                    selectedNewResume.current = true;
                    setResumeId("");
                    setReview("");
                    setResume(null);
                  } else setJob(null);
                }}
              />
            </label>
            {mode === "resume" && resumeId && (
              <label className="block space-y-2 text-sm">
                <span>
                  Review the extracted text and remove any remaining personal
                  details before sending it to Groq.
                </span>
                <textarea
                  className={area}
                  rows={7}
                  maxLength={60000}
                  value={review}
                  onChange={(e) => {
                    setReview(e.target.value);
                    setResume(null);
                  }}
                />
              </label>
            )}
            {mode === "job" && !file && (
              <label className="block space-y-2 text-sm">
                <span>Or paste the job description</span>
                <textarea
                  className={area}
                  rows={5}
                  maxLength={60000}
                  value={jobText}
                  onChange={(e) => {
                    setJobText(e.target.value);
                    setJob(null);
                  }}
                />
              </label>
            )}
            <Button
              disabled={
                busy ||
                (mode === "resume"
                  ? resumeId
                    ? !review.trim()
                    : !file
                  : !file && !jobText.trim())
              }
              onClick={submit}
            >
              {busy
                ? "Processing…"
                : mode === "resume" && !resumeId
                  ? "Extract PDF text"
                  : "Analyze with Groq"}
            </Button>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          )}
        </div>
        {complete && (
          <div className="enter min-w-0 space-y-4 rounded-2xl bg-muted p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
              <p
                role="status"
                className="flex items-center gap-2 font-semibold text-[var(--sage)]"
              >
                <CircleCheck size={17} aria-hidden="true" />
                Analysis complete
              </p>
              <Button
                type="button"
                className="rounded-full px-5"
                aria-controls="practice-slot"
                onClick={openInterviewBooking}
              >
                <CalendarClock aria-hidden="true" />
                Book interview
              </Button>
            </div>
            {mode === "resume" && resume && (
              <div className="space-y-3">
                <h3 className="text-lg font-semibold">Resume profile</h3>
                <p>
                  <strong>Skills</strong> ·{" "}
                  {resume.skills.join(", ") || "None listed"}
                </p>
                <p>
                  <strong>Education</strong> ·{" "}
                  {[resume.education.degree, resume.education.branch]
                    .filter(Boolean)
                    .join(", ") || "None listed"}
                </p>
                <h4 className="font-semibold">Projects</h4>
                {resume.projects.length
                  ? resume.projects.map((p, i) => (
                      <p key={i}>
                        {p.name} · {p.technologies.join(", ")}
                      </p>
                    ))
                  : "None listed"}
              </div>
            )}
            {mode === "job" && job && (
              <div className="space-y-3">
                <h3 className="text-lg font-semibold">
                  {job.title || "Job requirements"}
                </h3>
                {Object.entries(job)
                  .filter(([key]) => key !== "title")
                  .map(([key, value]) => (
                    <div key={key}>
                      <h4 className="font-semibold capitalize">
                        {key.replaceAll("_", " ")}
                      </h4>
                      <p>
                        {Array.isArray(value) && value.length
                          ? value.join(" · ")
                          : "None listed"}
                      </p>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
