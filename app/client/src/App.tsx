import { useEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
Activity, ArrowLeft, BadgeCheck, Ban, CalendarClock, Camera, Check,
ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleUserRound, ClipboardList, CloudUpload,
FileText, HeartPulse, History, Home, ImagePlus, Languages, Lock,
LogOut, Mail, MessageCircle, MessageCircleQuestion, Moon, Pill, Play, Plus, Search,
Settings as SettingsIcon, ShieldCheck, Sun,
Stethoscope, Trash2, UserRound, Users, X
} from "lucide-react";
import { fileToBase64, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { isRtl, LANGUAGES, t } from "./i18n";
import { COUNTRIES, countryFlagUrl, splitPhone, type Country } from "./countries";

type User = ApiResponse<typeof api, "me">["user"];
type RecordData = ApiResponse<typeof api, "getPatientRecord">;
type MediaItem = RecordData["sections"][number]["media"][number];
type WeekData = RecordData["weeks"][number];

const TOKEN_KEY = "rehab.token";
const FIELDS = actionFields<typeof Actions>();
const LANG_KEY = "rehab.lang";
const MODE_KEY = "rehab.mode";

// Support contacts shown on the Queries screen and the locked-account screen.
const ADMIN_WHATSAPP_URL = "https://wa.me/923394126983";
const ADMIN_WHATSAPP_DISPLAY = "+92 339 4126983";
const ADMIN_EMAIL = "rehabeasyapp@gmail.com";

export function Logo({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="rehab-logo-grad" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0a2a6b" />
          <stop offset="0.48" stopColor="#2563eb" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill="url(#rehab-logo-grad)" />
      {/* Double arc — recovery / progress symbol */}
      <path d="M13.5 13.5a15 15 0 0 1 21 0" fill="none" stroke="#fff" strokeWidth="2.2"
        strokeLinecap="round" opacity="0.65" />
      <path d="M17 16.8a10.5 10.5 0 0 1 14 0" fill="none" stroke="#fff" strokeWidth="2.2"
        strokeLinecap="round" />
      {/* Recovery figure — person with raised arms */}
      <circle cx="24" cy="23.5" r="3" fill="#fff" />
      <path
        d="M24 27v6.5M24 29.5 16.5 23M24 29.5l7.5-6.5M24 33.5 19.5 40M24 33.5l4.5 6.5"
        fill="none" stroke="#fff" strokeWidth="2.6"
        strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}

function TestCodeBox({ code, lang, emailNote }: { code: string; lang: string; emailNote?: string }) {
  // Colours come from the theme tokens, so the box follows Dark / Light
  // mode like the rest of the app instead of staying light-amber always.
  return (
    <div
      className="pop-in rounded-[var(--radius)] border-2 border-dashed p-4 text-center shadow-sm"
      style={{ borderColor: "var(--warn)", background: "var(--warn-soft)" }}
      role="status"
    >
      <p className="inline-block rounded-full px-3 py-1 text-xs font-bold uppercase tracking-widest text-white shadow-sm"
        style={{ background: "linear-gradient(120deg, #f59e0b, #d97706)" }}>
        {t(lang, "testBox")}
      </p>
      <p className="mt-2 font-mono text-4xl font-bold tracking-[0.3em] text-[var(--text)]">
        {code}
      </p>
      <p className="mt-1.5 text-xs font-semibold" style={{ color: "var(--warn)" }}>
        {t(lang, "codeValid")}
      </p>
      {emailNote && (
        <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs font-semibold" style={{ color: "var(--warn)" }}>
          <Mail size={13} /> {emailNote}
        </p>
      )}
    </div>
  );
}

// The code's delivery area on every OTP step. When the server really
// emailed the code, the code is NOT shown on screen at all — only a
// short "sent to your email" panel. The amber Test Only box appears
// solely when the email could not be sent, so a delivery problem shows
// a clear error and still never traps the user mid-flow (the Resend
// button sits right below, in OtpStepActions).
function OtpCodeArea({
  code, emailed, lang, emailNote,
}: {
  code: string; emailed: boolean; lang: string; emailNote?: string;
}) {
  if (emailed) {
    return (
      <div
        className="pop-in rounded-[var(--radius)] border p-4 text-center shadow-sm"
        style={{ borderColor: "var(--ok)", background: "var(--ok-soft)" }}
        role="status"
      >
        <p className="flex items-center justify-center gap-1.5 text-sm font-bold"
          style={{ color: "var(--ok)" }}>
          <Mail size={16} /> {emailNote || t(lang, "codeEmailed")}
        </p>
        <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
          {t(lang, "codeValid")}
        </p>
      </div>
    );
  }
  return (
    <>
      <p className="flex items-center gap-1.5 text-sm font-semibold"
        style={{ color: "var(--danger)" }} role="alert">
        <Mail size={15} /> {emailNote || t(lang, "codeInBox")}
      </p>
      <TestCodeBox code={code} lang={lang} />
    </>
  );
}

// Resend + edit-details row shown under EVERY OTP step, so a mistyped
// number or an expired code never traps the user on a dead screen.
function OtpStepActions({
  lang, onResend, resendPending, onEdit,
}: {
  lang: string;
  onResend: () => void;
  resendPending?: boolean;
  onEdit: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={ghostBtn} disabled={resendPending}
        onClick={onResend}>
        {resendPending ? "…" : t(lang, "resendCode")}
      </button>
      <button type="button" className={ghostBtn} onClick={onEdit}>
        {t(lang, "editDetails")}
      </button>
    </div>
  );
}

// Two-step delete: the first tap arms the button, the second confirms.
// Used for every delete that has no stronger gate (weeks, media,
// sessions, backups) so nothing vanishes on a single mistaken tap.
function ConfirmDeleteButton({
  lang, label, onConfirm, disabled, className, style,
}: {
  lang: string;
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(id);
  }, [armed]);
  if (!armed) {
    return (
      <button type="button" className={className} style={style} disabled={disabled}
        onClick={() => setArmed(true)}>
        <Trash2 size={16} /> {label}
      </button>
    );
  }
  return (
    <span className="expand-in inline-flex flex-wrap items-center gap-2">
      <button type="button" className={dangerBtn} style={{ background: "var(--danger)" }}
        disabled={disabled}
        onClick={() => { setArmed(false); onConfirm(); }}>
        <Trash2 size={16} /> {t(lang, "confirmDelete")}
      </button>
      <button type="button" className={ghostBtn} onClick={() => setArmed(false)}>
        {t(lang, "cancel")}
      </button>
    </span>
  );
}

// "Dr" prefix, done once and done right: a name already starting with
// Dr / Dr. / dr (any case) is never doubled, and one without it gains it.
function doctorDisplayName(name: string): string {
  const clean = name.trim().replace(/^dr\.?\s+/i, "");
  return clean ? `Dr ${clean}` : name;
}

// Client-side picture check shared by every photo upload: pictures
// only, any size. Returns a readable error or null.
function imageFileError(file: File): string | null {
  if (!file.type.startsWith("image/")) {
    return "That file is not a picture — photos can only be pictures.";
  }
  return null;
}

// The ONLY generic error text in the app, used when the real cause is
// genuinely unknown (a network drop, an unexpected failure with no
// message). Every known problem — wrong PIN, wrong phone, wrong OTP,
// pending / blocked / locked account — is explained by the server's own
// specific message, which errMsg passes through untouched.
const UNKNOWN_ERROR =
  "Something went wrong. Please try again — if it keeps happening, contact the Admin.";

function errMsg(e: unknown): string {
  return e instanceof Error && e.message ? e.message : UNKNOWN_ERROR;
}

// Small red line shown directly under one form field, so the user sees
// exactly which field is wrong (patient sign-up name / phone / email).
function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="pop-in mt-1.5 flex items-start gap-1.5 text-sm font-semibold"
      style={{ color: "var(--danger)" }} role="alert">
      <CircleAlert size={15} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
    </p>
  );
}

function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      className="pop-in flex items-start gap-2.5 rounded-3xl border px-4 py-3 text-sm font-medium"
      style={{
        background: "var(--danger-soft)", color: "var(--danger)",
        borderColor: "var(--danger)",
      }}
      role="alert"
    >
      <CircleAlert size={18} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
    </p>
  );
}

function OkNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      className="pop-in flex items-start gap-2.5 rounded-3xl border px-4 py-3 text-sm font-medium"
      style={{
        background: "var(--ok-soft)", color: "var(--ok)",
        borderColor: "var(--ok)",
      }}
      role="status"
    >
      <CircleCheck size={18} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
    </p>
  );
}

// Shimmering placeholder rows while a list loads.
function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-[76px] w-full" />
      ))}
    </div>
  );
}

const inputCls =
  "w-full rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left text-base text-[var(--text)] shadow-sm outline-none focus:border-[var(--accent)]";
const labelCls = "mb-1.5 block text-sm font-semibold text-[var(--text)]";
const primaryBtn =
  "rehab-gradient btn-gradient inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-base font-semibold text-white hover:brightness-110 disabled:opacity-50";
const ghostBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-base font-medium text-[var(--text)] shadow-sm hover:bg-[var(--surface-alt)] disabled:opacity-50";
const dangerBtn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-base font-semibold text-white shadow-md hover:brightness-110 disabled:opacity-50";

// Phone number field with a country selector. The user first picks their
// country from the full searchable list (every country with its dial
// code), then types the number; the value handed to the parent is always
// the full international number ("+92…", "+1…"). The selector opens on
// Pakistan +92 by default — it only shows another country when the user
// picks one, or when an existing stored number belongs to one.
function PhoneInput({
  id,
  label,
  value,
  onChange,
  fieldProps,
  placeholder,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  fieldProps?: InputHTMLAttributes<HTMLInputElement>;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Country | null>(null);
  const { country: derived, local } = splitPhone(value);
  // A country the user just picked wins over the one derived from the
  // number, so two countries sharing a code (+1, +7, +262…) keep the
  // exact name the user chose.
  const country = picked && picked.code === derived.code ? picked : derived;
  const flagSrc = countryFlagUrl(country.iso);
  const q = query.trim().toLowerCase();
  const matches = COUNTRIES.filter(
    (c) =>
      q === "" ||
      c.name.toLowerCase().includes(q) ||
      c.code.slice(1).startsWith(q.replace(/^\+/, "")),
  );
  return (
    <div>
      <label className={labelCls} htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        <button
          type="button"
          aria-label={`Country: ${country.name}, code ${country.code}. Tap to change country`}
          aria-expanded={open}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-base font-semibold text-[var(--text)] shadow-sm"
          onClick={() => setOpen((v) => !v)}
        >
          {flagSrc ? (
            <img src={flagSrc} alt="" width={26} height={20}
              className="h-5 w-[26px] shrink-0 rounded-[4px] object-cover ring-1 ring-black/10" />
          ) : (
            <span aria-hidden="true"
              className="flex h-5 w-[26px] shrink-0 items-center justify-center rounded-[4px] bg-[var(--surface-alt)] text-[9px] font-bold">
              {country.iso}
            </span>
          )}
          {country.code}
          <ChevronDown size={16} className="text-[var(--dim)]" />
        </button>
        <input
          id={id}
          {...fieldProps}
          maxLength={17}
          className={`${inputCls} min-w-0 flex-1`}
          value={local}
          inputMode="tel"
          placeholder={placeholder ?? "Enter your phone number"}
          autoComplete="tel"
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith("+")) {
              // A full international number pasted in one go is kept —
              // except a trunk 0 right after the country code, which is
              // stripped ("+920300…" becomes "+92300…").
              const parts = splitPhone(v);
              onChange(`${parts.country.code}${parts.local}`);
            } else {
              // A leading 0 typed in the field (the national trunk) is
              // removed as it is typed: with +92 selected, "0300…" is
              // stored as "+92300…", never "+920300…".
              onChange(`${country.code}${v.replace(/^0+/, "")}`);
            }
          }}
        />
      </div>
      {open && (
        <div className="mt-2 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-md">
          <div className="relative">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
            <input
              aria-label="Search countries"
              placeholder="Search country or code"
              className={`${inputCls} pl-11`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <ul className="mt-1 max-h-60 overflow-y-auto">
            {matches.map((c) => (
              <li key={c.name}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--surface-alt)]"
                  onClick={() => {
                    setPicked(c);
                    onChange(`${c.code}${local}`);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  {countryFlagUrl(c.iso) ? (
                    <img src={countryFlagUrl(c.iso)} alt="" width={28} height={21} loading="lazy"
                      className="h-[21px] w-7 shrink-0 rounded-[4px] object-cover ring-1 ring-black/10" />
                  ) : (
                    <span aria-hidden="true"
                      className="flex h-[21px] w-7 shrink-0 items-center justify-center rounded-[4px] bg-[var(--surface-alt)] text-[9px] font-bold">
                      {c.iso}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="shrink-0 font-semibold">{c.code}</span>
                </button>
              </li>
            ))}
            {matches.length === 0 && (
              <li className="px-3 py-2.5 text-sm text-[var(--dim)]">No country found</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function Avatar({ url, name, size = 48 }: { url: string | null; name: string; size?: number }) {
  if (url) {
    return (
      <img
        src={url}
        alt={name}
        className="shrink-0 rounded-full object-cover shadow-md ring-2 ring-white/70"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="rehab-gradient flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-md ring-2 ring-white/40"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
      aria-hidden="true"
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function fmtDateOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    day: "numeric", month: "short", year: "numeric",
  });
}

// Treatment week status. A week runs 7 days from its start date, but a
// date alone never makes a week "Completed" — something must actually be
// written in it. A week with no start date is "Not added yet", never
// "Upcoming".
type WeekStatus = "Completed" | "Current" | "Upcoming" | "Not added yet";
function weekStatus(week: {
  startDate: string; exercises: string; outcomes: string; goals: string;
}): WeekStatus {
  if (!week.startDate) return "Not added yet";
  const start = new Date(`${week.startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return "Not added yet";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
  if (end.getTime() <= today.getTime()) {
    const hasContent =
      week.exercises.trim() !== "" || week.outcomes.trim() !== "" || week.goals.trim() !== "";
    return hasContent ? "Completed" : "Not added yet";
  }
  if (start.getTime() <= today.getTime()) return "Current";
  return "Upcoming";
}

function weekStatusLabel(status: WeekStatus, lang: string): string {
  return status === "Not added yet" ? t(lang, "notAddedYet") : status;
}

function weekStatusStyle(status: WeekStatus): { background: string; color: string } {
  if (status === "Completed") return { background: "var(--accent-soft)", color: "var(--accent-strong)" };
  if (status === "Current") return { background: "var(--ok-soft)", color: "var(--ok)" };
  return { background: "var(--surface-alt)", color: "var(--dim)" };
}

// ONE OTP input, shown as six boxes: a single invisible input lies over
// the boxes and takes every keystroke and paste, so there is never a
// second text field under the boxes — what you see is what you type in.
// The input takes focus the moment it appears: the OTP step only ever
// renders after a code has been sent, so the user's cursor moves
// straight from the email / phone field they just filled to the code
// boxes, ready to type the code with no extra tap.
function OtpBoxesInput({
  id, value, onChange, lang,
}: {
  id: string; value: string; onChange: (v: string) => void; lang?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const digits = value.padEnd(6, " ").slice(0, 6).split("");
  return (
    <div>
      <div className="relative mx-auto w-fit">
        <div className="flex justify-center gap-2" aria-hidden="true">
          {digits.map((d, i) => {
            const filled = d.trim() !== "";
            const active = value.length === i;
            return (
              <span
                key={filled ? `${i}-filled` : `${i}-empty`}
                className={`flex h-14 w-11 items-center justify-center rounded-2xl border-2 text-xl font-extrabold tracking-tight transition-all duration-200 ${filled ? "otp-pop" : ""}`}
                style={{
                  borderColor: active ? "var(--accent)" : filled ? "var(--accent)" : "var(--border)",
                  background: filled ? "var(--accent-soft)" : "var(--surface)",
                  color: "var(--text)",
                  boxShadow: active ? "0 0 0 4px var(--accent-soft)" : undefined,
                  transform: active ? "scale(1.06)" : undefined,
                }}
              >
                {d.trim()}
              </span>
            );
          })}
        </div>
        <label className="sr-only" htmlFor={id}>{lang ? t(lang, "enterOtp") : "Enter OTP"}</label>
        <input
          ref={inputRef}
          id={id}
          className="absolute inset-0 h-full w-full cursor-text opacity-0"
          value={value}
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label={lang ? t(lang, "enterOtp") : "Enter OTP"}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </div>
      <p className="mt-1.5 text-center text-xs text-[var(--dim)]">
        Paste the full OTP in one go
      </p>
    </div>
  );
}

function AdminContactButtons() {
  return (
    <div className="space-y-2">
      <a
        href={ADMIN_WHATSAPP_URL}
        target="_blank"
        rel="noreferrer"
        className={`${primaryBtn} w-full`}
      >
        <MessageCircle size={18} /> WhatsApp Admin
      </a>
      <a href={`mailto:${ADMIN_EMAIL}`} className={`${ghostBtn} w-full`}>
        <Mail size={18} /> Email Admin
      </a>
    </div>
  );
}

function LockedNotice({ onBack }: { onBack: () => void }) {
  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> Back
      </button>
      <div className="flex justify-center py-2">
        <span className="pop-in flex h-20 w-20 items-center justify-center rounded-full shadow-md"
          style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
          <Lock size={34} />
        </span>
      </div>
      <h2 className="text-center text-2xl font-extrabold tracking-tight">Account Locked</h2>
      <p className="text-center text-base">
        3 wrong attempts. Your account is locked for 15 minutes for security.
      </p>
      <p className="text-center text-sm font-medium">Please contact Admin:</p>
      <AdminContactButtons />
    </div>
  );
}

// The one language chooser popup — used on Welcome and in Settings.
function LanguagePickerDialog({
  lang, onPick, onClose,
}: {
  lang: string; onPick: (code: string) => void; onClose: () => void;
}) {
  return (
    <div className="dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label={t(lang, "chooseLanguage")}>
      <div className="rehab-card dialog-panel max-h-[80vh] w-full max-w-sm overflow-y-auto rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-extrabold tracking-tight">{t(lang, "chooseLanguage")}</h2>
          <button type="button" aria-label={t(lang, "cancel")}
            className="flex h-9 w-9 items-center justify-center text-[var(--dim)]"
            onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {LANGUAGES.map((l) => (
            <li key={l.code}>
              <button type="button"
                className="flex w-full items-center justify-between py-3 text-left text-base"
                aria-current={lang === l.code ? "true" : undefined}
                onClick={() => { onPick(l.code); onClose(); }}>
                <span>
                  {l.label}
                  {l.code === "en" && (
                    <span className="ml-2 text-xs text-[var(--dim)]">(default)</span>
                  )}
                </span>
                {lang === l.code && <Check size={18} style={{ color: "var(--accent)" }} />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// Queries / Contact — WhatsApp and email for the app team.
function QueriesDialog({ lang, onClose }: { lang: string; onClose: () => void }) {
  return (
    <div className="dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label={t(lang, "queries")}>
      <div className="rehab-card dialog-panel w-full max-w-sm rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-extrabold tracking-tight">{t(lang, "queries")}</h2>
          <button type="button" aria-label={t(lang, "cancel")}
            className="flex h-9 w-9 items-center justify-center text-[var(--dim)]"
            onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">We reply as soon as possible</p>
        <div className="mt-4 space-y-4">
          <div className="rounded-3xl border border-[var(--border)] p-4">
            <p className="text-sm font-semibold">WhatsApp</p>
            <p className="mt-0.5 text-base">{ADMIN_WHATSAPP_DISPLAY}</p>
            <a href={ADMIN_WHATSAPP_URL} target="_blank" rel="noreferrer"
              className={`${primaryBtn} mt-3 w-full`}>
              <MessageCircle size={18} /> Chat on WhatsApp
            </a>
          </div>
          <div className="rounded-3xl border border-[var(--border)] p-4">
            <p className="text-sm font-semibold">Email</p>
            <p className="mt-0.5 break-all text-base">{ADMIN_EMAIL}</p>
            <a href={`mailto:${ADMIN_EMAIL}`} className={`${ghostBtn} mt-3 w-full`}>
              <Mail size={18} /> Send Email
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth screens
// ---------------------------------------------------------------------------

function LoginForm({
  lang,
  onDone,
  onBack,
  onForgot,
}: {
  lang: string;
  onDone: (token: string) => void;
  onBack: () => void;
  onForgot: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [testCode, setTestCode] = useState<string | null>(null);
  const [emailNote, setEmailNote] = useState("");
  const [emailed, setEmailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedView, setLockedView] = useState(false);

  const handleError = (e: unknown, fallback: string) => {
    const msg = e instanceof Error ? e.message : fallback;
    if (msg.toLowerCase().includes("locked")) {
      setLockedView(true);
      setError(null);
    } else {
      setError(msg);
    }
  };

  const start = useMutation({
    mutationFn: async () => await api.loginStart({ phone: phone.trim(), pin }),
    onSuccess: (r) => {
      setTestCode(r.testCode);
      setEmailNote(r.emailNote);
      setEmailed(r.emailed);
      setCode("");
      setError(null);
    },
    onError: (e) => handleError(e, UNKNOWN_ERROR),
  });
  const verify = useMutation({
    mutationFn: async () => await api.loginVerify({ phone: phone.trim(), code: code.trim() }),
    onSuccess: (r) => {
      localStorage.setItem(TOKEN_KEY, r.token);
      onDone(r.token);
    },
    onError: (e) => handleError(e, UNKNOWN_ERROR),
  });

  if (lockedView) {
    return <LockedNotice onBack={onBack} />;
  }

  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="text-2xl font-extrabold tracking-tight">
        {testCode === null ? t(lang, "login") : t(lang, "enterOtp")}
      </h2>
      {testCode === null ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (phone.replace(/\D/g, "").length < 7 || !pin) {
              setError("Enter your phone number and PIN.");
              return;
            }
            start.mutate();
          }}
        >
          <PhoneInput id="login-phone" label={t(lang, "phone")} value={phone} onChange={setPhone}
            fieldProps={FIELDS.loginStart.phone} />
          <div>
            <label className={labelCls} htmlFor="login-pin">{t(lang, "pin")}</label>
            <input id="login-pin" {...FIELDS.loginStart.pin} className={inputCls} value={pin} type="password"
              placeholder="Enter your PIN"
              inputMode="numeric" autoComplete="current-password"
              onChange={(e) => setPin(e.target.value)} />
          </div>
          <div className="text-right">
            <button type="button"
              className="text-sm font-semibold"
              style={{ color: "var(--accent)", minHeight: 36 }}
              onClick={onForgot}>
              {t(lang, "forgotPin")}?
            </button>
          </div>
          <ErrorNote message={error} />
          <button type="submit" className={`${primaryBtn} w-full`} disabled={start.isPending}>
            {start.isPending ? "…" : t(lang, "login")}
          </button>
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 6) {
              setError("Enter the 6-digit code.");
              return;
            }
            verify.mutate();
          }}
        >
          <OtpCodeArea code={testCode} emailed={emailed} lang={lang} emailNote={emailNote} />
          <OtpBoxesInput id="login-code" value={code} onChange={setCode} lang={lang} />
          <ErrorNote message={error} />
          <button type="submit" className={`${primaryBtn} w-full`} disabled={verify.isPending}>
            {verify.isPending ? "…" : t(lang, "verifyOtp")}
          </button>
          <OtpStepActions lang={lang}
            onResend={() => start.mutate()}
            resendPending={start.isPending}
            onEdit={() => { setTestCode(null); setCode(""); setError(null); }} />
        </form>
      )}
    </div>
  );
}

function ForgotPasswordForm({
  lang,
  onBack,
  onDone,
}: {
  lang: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [testCode, setTestCode] = useState<string | null>(null);
  const [emailNote, setEmailNote] = useState("");
  const [emailed, setEmailed] = useState(false);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lockedView, setLockedView] = useState(false);
  const [done, setDone] = useState(false);

  const handleError = (e: unknown, fallback: string) => {
    const msg = e instanceof Error ? e.message : fallback;
    if (msg.toLowerCase().includes("locked")) {
      setLockedView(true);
      setError(null);
    } else {
      setError(msg);
    }
  };

  const request = useMutation({
    mutationFn: async () => await api.requestPasswordResetCode({ phone: phone.trim() }),
    onSuccess: (r) => {
      setTestCode(r.testCode);
      setEmailNote(r.emailNote);
      setEmailed(r.emailed);
      setCode("");
      setError(null);
    },
    onError: (e) => handleError(e, UNKNOWN_ERROR),
  });

  // No "Request OTP" button (same as Sign Up): once a complete phone
  // number is typed and typing pauses, the code is sent on its own and
  // the OTP fields open below. One send per number; the OTP step's
  // Resend button asks for a fresh code.
  const sentKeyRef = useRef("");
  const requestMutate = request.mutate;
  const phoneDigits = phone.replace(/\D/g, "").length;
  useEffect(() => {
    if (testCode !== null || phoneDigits < 10) return;
    if (sentKeyRef.current === phone.trim()) return;
    const id = window.setTimeout(() => {
      sentKeyRef.current = phone.trim();
      requestMutate();
    }, 900);
    return () => window.clearTimeout(id);
  }, [phone, phoneDigits, testCode, requestMutate]);
  const reset = useMutation({
    mutationFn: async () =>
      await api.resetPinWithCode({ phone: phone.trim(), code: code.trim(), newPin: pin }),
    onSuccess: () => setDone(true),
    onError: (e) => handleError(e, UNKNOWN_ERROR),
  });

  if (lockedView) {
    return <LockedNotice onBack={onBack} />;
  }

  if (done) {
    return (
      <div className="space-y-4">
        <div className="flex justify-center py-4">
          <span className="rehab-gradient pop-in flex h-20 w-20 items-center justify-center rounded-full text-white"
            style={{ boxShadow: "var(--shadow-btn)" }}>
            <BadgeCheck size={38} />
          </span>
        </div>
        <h2 className="text-center text-2xl font-extrabold tracking-tight">PIN Reset</h2>
        <p className="text-center text-base">
          Saved successfully. Log in with your new PIN.
        </p>
        <button type="button" className={`${primaryBtn} w-full`} onClick={onDone}>
          {t(lang, "login")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="text-2xl font-extrabold tracking-tight">
        {testCode === null ? t(lang, "forgotPin") : t(lang, "enterOtp")}
      </h2>
      {testCode === null ? (
        <form
          className="space-y-3"
          onSubmit={(e) => e.preventDefault()}
        >
          <PhoneInput id="fp-phone" label={t(lang, "phone")} value={phone} onChange={setPhone}
            fieldProps={FIELDS.requestPasswordResetCode.phone} />
          <ErrorNote message={error} />
          {error && error.toLowerCase().includes("contact the admin") && <AdminContactButtons />}
          {request.isPending && (
            <p className="text-sm font-medium text-[var(--dim)]">Sending code…</p>
          )}
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 6) { setError("Enter the 6-digit code."); return; }
            if (pin.length < 4) { setError("Choose a PIN of at least 4 digits."); return; }
            if (pin !== confirmPin) { setError("Create PIN and Confirm PIN do not match."); return; }
            reset.mutate();
          }}
        >
          <OtpCodeArea code={testCode} emailed={emailed} lang={lang} emailNote={emailNote} />
          <OtpBoxesInput id="fp-code" value={code} onChange={setCode} lang={lang} />
          <div>
            <label className={labelCls} htmlFor="fp-pin">Create PIN</label>
            <input id="fp-pin" {...FIELDS.resetPinWithCode.newPin} className={inputCls} value={pin}
              type="password" placeholder="Create a PIN" inputMode="numeric"
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          </div>
          <div>
            <label className={labelCls} htmlFor="fp-pin2">Confirm PIN</label>
            <input id="fp-pin2" className={inputCls} value={confirmPin}
              type="password" placeholder="Confirm your PIN" inputMode="numeric"
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))} />
          </div>
          <ErrorNote message={error} />
          <button type="submit" className={`${primaryBtn} w-full`} disabled={reset.isPending}>
            {reset.isPending ? "…" : "Reset PIN"}
          </button>
          <OtpStepActions lang={lang}
            onResend={() => request.mutate()}
            resendPending={request.isPending}
            onEdit={() => { setTestCode(null); setCode(""); setError(null); }} />
        </form>
      )}
    </div>
  );
}

function SignupForm({
  lang,
  role,
  onBack,
  onFinished,
  onToWelcome,
}: {
  lang: string;
  role: "admin" | "doctor" | "patient";
  onBack: () => void;
  onFinished: () => void;
  onToWelcome: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [testCode, setTestCode] = useState<string | null>(null);
  const [emailNote, setEmailNote] = useState("");
  const [emailed, setEmailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Per-field errors (patient sign-up): the server names the exact field
  // that does not match the doctor's record, and the message is shown
  // under that field — never as one generic form error.
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string; phone?: string; email?: string;
  }>({});
  const [done, setDone] = useState<{ status: string; message: string } | null>(null);

  const request = useMutation({
    mutationFn: async () =>
      await api.requestSignupCode({
        role, name: name.trim(), phone: phone.trim(), email: email.trim(),
      }),
    onSuccess: (r) => {
      setTestCode(r.testCode);
      setEmailNote(r.emailNote);
      setEmailed(r.emailed);
      setCode("");
      setError(null);
      setFieldErrors({});
    },
    onError: (e) => {
      const msg = errMsg(e);
      if (msg === "Your phone number doesn't match.") {
        setFieldErrors({ phone: msg });
        setError(null);
      } else if (msg === "Your name doesn't match.") {
        setFieldErrors({ name: msg });
        setError(null);
      } else if (msg === "Your email doesn't match.") {
        setFieldErrors({ email: msg });
        setError(null);
      } else {
        setFieldErrors({});
        setError(msg);
      }
    },
  });
  const complete = useMutation({
    mutationFn: async () =>
      await api.completeSignup({ phone: phone.trim(), code: code.trim(), pin }),
    onSuccess: (r) => setDone(r),
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });

  const detailsFilled =
    name.trim().length >= 2 &&
    phone.replace(/\D/g, "").length >= 7 &&
    (role === "patient" ? true : email.includes("@"));

  // No "Request OTP" button: once Name, Phone and Email are all filled
  // in AND typing has paused, the code is sent on its own and the OTP /
  // Create PIN / Confirm PIN / Create Account fields open below on this
  // same page — the details form stays on screen the whole time, so a
  // typo can be corrected above and a fresh code asked for with Resend.
  // The pause matters: the send never fires mid-typing (for example the
  // moment a 5-digit half-number happens to pass the length check).
  const sentKeyRef = useRef("");
  const detailsKey = `${name.trim()}|${phone.trim()}|${email.trim()}`;
  const requestMutate = request.mutate;
  useEffect(() => {
    if (!detailsFilled || testCode !== null) return;
    if (sentKeyRef.current === detailsKey) return;
    const id = window.setTimeout(() => {
      sentKeyRef.current = detailsKey;
      requestMutate();
    }, 900);
    return () => window.clearTimeout(id);
  }, [detailsFilled, testCode, detailsKey, requestMutate]);

  if (done) {
    if (done.status === "pending") {
      return (
        <div className="space-y-4">
          <div className="flex justify-center py-4">
            <span className="rehab-gradient pop-in flex h-20 w-20 items-center justify-center rounded-full text-white"
              style={{ boxShadow: "var(--shadow-btn)" }}>
              <BadgeCheck size={38} />
            </span>
          </div>
          <h2 className="text-center text-2xl font-extrabold tracking-tight">Request Sent</h2>
          <p className="text-center text-base">
            Your account will be active after Admin approval. You cannot login until the
            Admin approves your request.
          </p>
          <p className="text-center">
            <span className="inline-block rounded-full px-3 py-1 text-sm font-bold"
              style={{ background: "var(--warn-soft)", color: "var(--warn)" }}>
              Status: PENDING
            </span>
          </p>
          <button type="button" className={`${primaryBtn} w-full`} onClick={onToWelcome}>
            Back to Welcome
          </button>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <div className="flex justify-center py-4">
          <span className="rehab-gradient pop-in flex h-20 w-20 items-center justify-center rounded-full text-white"
            style={{ boxShadow: "var(--shadow-btn)" }}>
            <BadgeCheck size={38} />
          </span>
        </div>
        <p className="text-center text-base">{done.message}</p>
        <button type="button" className={`${primaryBtn} w-full`} onClick={onFinished}>
          {t(lang, "login")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="text-2xl font-extrabold tracking-tight">
        {role === "admin"
          ? "Set up the Admin account"
          : `Sign Up - ${role === "doctor" ? "Doctor" : "Patient"}`}
      </h2>
      <form
        className="space-y-3"
        onSubmit={(e) => e.preventDefault()}
      >
          <div>
            <label className={labelCls} htmlFor="su-name">{t(lang, "name")}</label>
            <input id="su-name" {...FIELDS.requestSignupCode.name} className={inputCls} value={name} autoComplete="name"
              placeholder="Enter your full name"
              aria-invalid={fieldErrors.name ? true : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setFieldErrors((f) => ({ ...f, name: undefined }));
              }} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <PhoneInput id="su-phone" label={t(lang, "phone")} value={phone}
              onChange={(v) => {
                setPhone(v);
                setFieldErrors((f) => ({ ...f, phone: undefined }));
              }}
              fieldProps={FIELDS.requestSignupCode.phone} />
            <FieldError message={fieldErrors.phone} />
          </div>
          <div>
            <label className={labelCls} htmlFor="su-email">
              {t(lang, "email")}{role === "patient" ? " (optional)" : ""}
            </label>
            <input id="su-email" {...FIELDS.requestSignupCode.email} className={inputCls} value={email} inputMode="email"
              placeholder="Enter your email"
              autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              aria-invalid={fieldErrors.email ? true : undefined}
              onChange={(e) => {
                setEmail(e.target.value.toLowerCase());
                setFieldErrors((f) => ({ ...f, email: undefined }));
              }} />
            <FieldError message={fieldErrors.email} />
          </div>
          {testCode === null && <ErrorNote message={error} />}
          {testCode === null && role === "patient" &&
            (fieldErrors.name || fieldErrors.phone) && (
            <p className="text-sm font-medium text-[var(--dim)]">
              Please ask your doctor to add you first.
            </p>
          )}
          {testCode === null && role === "patient" &&
            (error || fieldErrors.name || fieldErrors.phone || fieldErrors.email) && (
            <button type="button" className={ghostBtn}
              onClick={() => {
                // Stay right here on the form: clear the error, allow a
                // fresh send for the corrected details, and put the
                // cursor back in the name field.
                setError(null);
                setFieldErrors({});
                sentKeyRef.current = "";
                const el = document.getElementById("su-name");
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
                el?.focus({ preventScroll: true });
              }}>
              Edit my details
            </button>
          )}
          {testCode === null && request.isPending && (
            <p className="text-sm font-medium text-[var(--dim)]">Sending code…</p>
          )}
      </form>
      {testCode !== null && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 6) { setError("Enter the 6-digit code."); return; }
            if (pin.length < 4) { setError("Choose a PIN of at least 4 digits."); return; }
            if (pin !== confirmPin) { setError("Create PIN and Confirm PIN do not match."); return; }
            complete.mutate();
          }}
        >
          <OtpCodeArea code={testCode} emailed={emailed} lang={lang} emailNote={emailNote} />
          <OtpBoxesInput id="su-code" value={code} onChange={setCode} lang={lang} />
          <div>
            <label className={labelCls} htmlFor="su-pin">Create PIN</label>
            <input id="su-pin" {...FIELDS.completeSignup.pin} className={inputCls} value={pin} type="password"
              placeholder="Create a PIN"
              inputMode="numeric"
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          </div>
          <div>
            <label className={labelCls} htmlFor="su-pin2">Confirm PIN</label>
            <input id="su-pin2" className={inputCls} value={confirmPin} type="password"
              placeholder="Confirm your PIN"
              inputMode="numeric"
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))} />
          </div>
          <ErrorNote message={error} />
          <button type="submit" className={`${primaryBtn} w-full`} disabled={complete.isPending}>
            {complete.isPending ? "…" : "Create Account"}
          </button>
          <OtpStepActions lang={lang}
            onResend={() => {
              // Resend always uses the details as they stand NOW, so a
              // corrected name / phone / email gets the fresh code.
              sentKeyRef.current = detailsKey;
              request.mutate();
            }}
            resendPending={request.isPending}
            onEdit={() => { setTestCode(null); setCode(""); setError(null); }} />
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

function MediaStrip({
  token,
  patientId,
  media,
  targetKind,
  sectionKind,
  weekId,
  readOnly,
  lang = "en",
}: {
  token: string;
  patientId: number;
  media: MediaItem[];
  targetKind: "section" | "week";
  sectionKind?: "documentation" | "history" | "assessment";
  weekId?: number;
  readOnly?: boolean;
  lang?: string;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState<MediaItem | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["record", patientId] });

  const uploadOne = async (file: File) => {
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    if (!isImage && !isVideo) {
      throw new Error("That file is not a picture or a video.");
    }
    const { dataBase64, mimeType } = await fileToBase64(file);
    await api.addMedia({
      token, patientId, targetKind,
      sectionKind: sectionKind ?? null,
      weekId: weekId ?? null,
      mediaType: isImage ? "image" : "video",
      fileName: file.name.slice(0, 120),
      dataBase64, mimeType,
    });
  };

  // Several files can be picked at once from the gallery; they upload
  // one after another and the first real error is shown, not swallowed.
  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        await uploadOne(file);
      }
      invalidate();
    } catch (e) {
      setError(e instanceof Error ? e.message : UNKNOWN_ERROR);
      invalidate();
    } finally {
      setBusy(false);
    }
  };

  const remove = useMutation({
    mutationFn: async (mediaId: number) =>
      await api.deleteMedia({ token, patientId, mediaId }),
    onSuccess: () => {
      setViewer(null);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });

  const displayName = (m: MediaItem) =>
    m.name || (m.mediaType === "image" ? `picture-${m.id}.jpg` : `video-${m.id}.mp4`);

  return (
    <div className="mt-3">
      {/* No bare "Media" heading over an empty area. */}
      {(media.length > 0 || !readOnly) && (
        <p className="text-sm font-semibold">Media</p>
      )}
      {media.length > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {media.map((m) =>
            m.url ? (
              <button
                key={m.id}
                type="button"
                aria-label={`Open ${displayName(m)}`}
                className="group relative block overflow-hidden rounded-3xl shadow-sm ring-1 ring-black/5"
                onClick={() => setViewer(m)}
              >
                {m.mediaType === "image" ? (
                  <img src={m.url} alt={displayName(m)}
                    className="aspect-square w-full object-cover transition duration-300 group-hover:scale-105" />
                ) : (
                  <>
                    <video src={m.url} preload="metadata"
                      className="aspect-square w-full bg-black object-cover transition duration-300 group-hover:scale-105" />
                    <span
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      aria-hidden="true"
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-full text-white shadow-lg backdrop-blur-sm transition duration-300 group-hover:scale-110"
                        style={{ background: "rgba(11,27,58,0.62)" }}>
                        <Play size={17} fill="currentColor" />
                      </span>
                    </span>
                  </>
                )}
              </button>
            ) : null,
          )}
        </div>
      )}
      {!readOnly && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input ref={cameraInput} type="file" accept="image/*,video/*" capture="environment"
            className="hidden"
            aria-label="Take a picture or video with the camera"
            onChange={(e) => {
              void upload(e.target.files);
              e.target.value = "";
            }} />
          <input ref={galleryInput} type="file" accept="image/*,video/*" multiple className="hidden"
            aria-label="Choose pictures or videos from the gallery"
            onChange={(e) => {
              void upload(e.target.files);
              e.target.value = "";
            }} />
          <button type="button" className={ghostBtn} disabled={busy}
            onClick={() => cameraInput.current?.click()}>
            <Camera size={18} /> Camera
          </button>
          <button type="button" className={ghostBtn} disabled={busy}
            onClick={() => galleryInput.current?.click()}>
            <ImagePlus size={18} /> Gallery
          </button>
          {busy && <span className="text-sm text-[var(--dim)]">Uploading…</span>}
        </div>
      )}
      <ErrorNote message={error} />

      {viewer && viewer.url && (
        <div className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog" aria-modal="true" aria-label="Media Viewer">
          <div className="rehab-card dialog-panel max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[var(--radius)] bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="min-w-0 flex-1 truncate text-base font-bold">
                {displayName(viewer)}
              </h3>
              <button type="button" aria-label="Close media viewer"
                className="flex h-9 w-9 shrink-0 items-center justify-center text-[var(--dim)]"
                onClick={() => setViewer(null)}>
                <X size={20} />
              </button>
            </div>
            <p className="text-xs text-[var(--dim)]">
              {viewer.mediaType === "image" ? "Picture - full view" : "Video - tap to play"}
            </p>
            <div className="mt-3">
              {viewer.mediaType === "image" ? (
                <img src={viewer.url} alt={displayName(viewer)}
                  className="w-full rounded-2xl object-contain" />
              ) : (
                <video src={viewer.url} controls playsInline
                  className="w-full rounded-2xl bg-black" />
              )}
            </div>
            {!readOnly && (
              <div className="mt-3">
                <ConfirmDeleteButton lang={lang} label="Delete Media"
                  className={`${dangerBtn} w-full`}
                  disabled={remove.isPending}
                  onConfirm={() => remove.mutate(viewer.id)} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record views
// ---------------------------------------------------------------------------

const SECTION_META = [
  { kind: "documentation" as const, icon: FileText, labelKey: "documentation" as const },
  { kind: "history" as const, icon: History, labelKey: "history" as const },
  { kind: "assessment" as const, icon: ClipboardList, labelKey: "assessment" as const },
];

function SectionScreen({
  token, patientId, patientName, kind, initialText, media, lang, number, onBack,
}: {
  token: string; patientId: number; patientName: string;
  kind: "documentation" | "history" | "assessment";
  initialText: string; media: MediaItem[]; lang: string; number: number;
  onBack: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(initialText);
  const [savedTick, setSavedTick] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = SECTION_META.find((s) => s.kind === kind);
  const Icon = meta?.icon ?? FileText;
  const title = t(lang, meta?.labelKey ?? "documentation");
  const save = useMutation({
    mutationFn: async () => await api.saveSection({ token, patientId, kind, text }),
    onSuccess: () => {
      setSavedTick(true);
      queryClient.invalidateQueries({ queryKey: ["record", patientId] });
      window.setTimeout(() => setSavedTick(false), 2500);
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight">
        <span className="rehab-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] text-base font-bold text-white shadow-md">
          {number}
        </span>
        <Icon size={22} style={{ color: "var(--accent)" }} />
        {title}
      </h2>
      <p className="text-sm text-[var(--dim)]">Patient: {patientName}</p>
      <section className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <label className={labelCls} htmlFor={`sec-text-${kind}`}>Written Notes</label>
        <textarea
          id={`sec-text-${kind}`}
          {...FIELDS.saveSection.text}
          className={`${inputCls} min-h-32`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter your notes…"
        />
        <div className="mt-2 flex items-center gap-3">
          <button type="button" className={primaryBtn} disabled={save.isPending}
            onClick={() => save.mutate()}>
            {save.isPending ? "…" : t(lang, "save")}
          </button>
          {savedTick && (
            <span className="pop-in flex items-center gap-1 text-sm font-semibold" style={{ color: "var(--ok)" }}>
              <Check size={16} /> {t(lang, "saved")}
            </span>
          )}
        </div>
        <MediaStrip token={token} patientId={patientId} media={media}
          targetKind="section" sectionKind={kind} lang={lang} />
        <ErrorNote message={error} />
      </section>
    </div>
  );
}

function WeekFormScreen({
  token, patientId, week, nextWeekNumber, lang, onBack, onSaved,
}: {
  token: string; patientId: number; week: WeekData | null; nextWeekNumber: number;
  lang: string; onBack: () => void; onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [weekNumber] = useState(
    week ? String(week.weekNumber) : String(nextWeekNumber),
  );
  const [startDate, setStartDate] = useState(week?.startDate ?? "");
  const [exercises, setExercises] = useState(week?.exercises ?? "");
  const [outcomes, setOutcomes] = useState(week?.outcomes ?? "");
  const [goals, setGoals] = useState(week?.goals ?? "");
  const [error, setError] = useState<string | null>(null);
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["record", patientId] });
  const save = useMutation({
    mutationFn: async () => {
      const num = Number(weekNumber);
      if (week) {
        return await api.updateWeek({
          token, patientId, weekId: week.id, weekNumber: num,
          startDate, exercises, outcomes, goals,
        });
      }
      return await api.addWeek({
        token, patientId, weekNumber: num, startDate, exercises, outcomes, goals,
      });
    },
    onSuccess: () => {
      invalidate();
      onSaved();
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="text-2xl font-extrabold tracking-tight">{week ? "Edit Week" : "Add Week"}</h2>
      <form
        className="space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          const num = Number(weekNumber);
          if (!Number.isInteger(num) || num < 1) {
            setError("Enter the week number.");
            return;
          }
          save.mutate();
        }}
      >
        <div>
          <label className={labelCls} htmlFor="wf-number">Week Number</label>
          {/* Weeks are numbered in order by the app — the number is shown
              for information and cannot be changed, so the plan never
              ends up with a gap. */}
          <input id="wf-number" {...FIELDS.addWeek.weekNumber} type="number" className={`${inputCls} opacity-70`}
            value={weekNumber} inputMode="numeric" readOnly aria-readonly="true" />
          <p className="mt-1 text-xs text-[var(--dim)]">
            Weeks are added in order — this is always the next week.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="wf-start">Start Date</label>
          <input id="wf-start" {...FIELDS.updateWeek.startDate} type="date" className={inputCls}
            value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="wf-ex">Treatment Exercises</label>
          <textarea id="wf-ex" {...FIELDS.updateWeek.exercises} className={`${inputCls} min-h-24`}
            placeholder="Enter exercises…"
            value={exercises} onChange={(e) => setExercises(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="wf-out">Outcomes</label>
          <textarea id="wf-out" {...FIELDS.updateWeek.outcomes} className={`${inputCls} min-h-24`}
            placeholder="Enter outcomes…"
            value={outcomes} onChange={(e) => setOutcomes(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="wf-goal">Therapeutic Goals</label>
          <textarea id="wf-goal" {...FIELDS.updateWeek.goals} className={`${inputCls} min-h-24`}
            placeholder="Enter goals…"
            value={goals} onChange={(e) => setGoals(e.target.value)} />
        </div>
        <ErrorNote message={error} />
        <button type="submit" className={`${primaryBtn} w-full`} disabled={save.isPending}>
          {save.isPending ? "…" : "Save Week"}
        </button>
      </form>
    </div>
  );
}

function WeekDetailScreen({
  token, patientId, patientName, week, lang, onBack, onEdit,
}: {
  token: string; patientId: number; patientName: string; week: WeekData;
  lang: string; onBack: () => void; onEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const status = weekStatus(week);
  const del = useMutation({
    mutationFn: async () => await api.deleteWeek({ token, patientId, weekId: week.id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["record", patientId] });
      onBack();
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xl font-extrabold tracking-tight">
          {t(lang, "week")} {week.weekNumber}
        </h2>
        <span className="rounded-full px-2.5 py-1 text-xs font-bold" style={weekStatusStyle(status)}>
          {weekStatusLabel(status, lang)}
        </span>
      </div>
      <p className="text-sm text-[var(--dim)]">Patient: {patientName}</p>
      <section className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <p className="text-sm text-[var(--dim)]">
          Start date:{" "}
          <span className="font-medium text-[var(--text)]">
            {week.startDate ? fmtDateOnly(`${week.startDate}T00:00:00`) : "Not added yet"}
          </span>
        </p>
        <div className="mt-3">
          <p className="text-sm font-semibold">Treatment Exercises</p>
          <p className="whitespace-pre-wrap text-base">
            {week.exercises || <span className="text-[var(--dim)]">Nothing written yet.</span>}
          </p>
        </div>
        <div className="mt-3">
          <p className="text-sm font-semibold">Outcomes</p>
          <p className="whitespace-pre-wrap text-base">
            {week.outcomes || <span className="text-[var(--dim)]">Nothing written yet.</span>}
          </p>
        </div>
        <div className="mt-3">
          <p className="text-sm font-semibold">Therapeutic Goals</p>
          <p className="whitespace-pre-wrap text-base">
            {week.goals || <span className="text-[var(--dim)]">Nothing written yet.</span>}
          </p>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className={primaryBtn} onClick={onEdit}>
            Edit Week
          </button>
          <ConfirmDeleteButton lang={lang} label="Delete Week"
            className="flex items-center gap-1 font-medium"
            style={{ color: "var(--danger)", minHeight: 44 }}
            disabled={del.isPending}
            onConfirm={() => del.mutate()} />
        </div>
        <MediaStrip token={token} patientId={patientId} media={week.media}
          targetKind="week" weekId={week.id} lang={lang} />
        <ErrorNote message={error} />
      </section>
    </div>
  );
}

function RecordReadOnly({
  record, lang, heading,
}: {
  record: RecordData; lang: string; heading?: string;
}) {
  const p = record.patient;
  return (
    <div className="space-y-4">
      <h3 className="pt-2 text-xl font-extrabold tracking-tight">{heading ?? t(lang, "myRecord")}</h3>
      {/* The patient's own details, at the top of their record. */}
      <section className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-5">
        <div className="flex items-center gap-3.5">
          <Avatar url={p.photoUrl} name={p.name} size={56} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold">{p.name}</p>
            <p className="text-sm text-[var(--dim)]">
              {[p.age != null ? `Age ${p.age}` : "", p.gender].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        {(p.condition || p.diagnosis) && (
          <div className="mt-3 space-y-0.5 text-base">
            {p.condition && <p>Condition: <span className="font-medium">{p.condition}</span></p>}
            {p.diagnosis && <p>Diagnosis: <span className="font-medium">{p.diagnosis}</span></p>}
          </div>
        )}
      </section>
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
      <div className="space-y-4">
      {record.sections.map((s, idx) => {
        const meta = SECTION_META.find((m) => m.kind === s.kind);
        const Icon = meta?.icon ?? FileText;
        return (
          <section key={s.kind}
            className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-5">
            <h3 className="flex items-center gap-2.5 text-lg font-bold">
              <span className="rehab-gradient flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-md">
                {idx + 1}
              </span>
              <Icon size={20} style={{ color: "var(--accent)" }} />
              {t(lang, meta?.labelKey ?? "documentation")}
            </h3>
            {s.text ? (
              <p className="mt-2 whitespace-pre-wrap text-base">{s.text}</p>
            ) : (
              <p className="mt-2 text-sm text-[var(--dim)]">{t(lang, "nothingWritten")}</p>
            )}
            <MediaStrip token="" patientId={record.patient.id} media={s.media}
              targetKind="section" readOnly lang={lang} />
          </section>
        );
      })}
      </div>
      <div className="space-y-4">
      <h3 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight">
        <span className="rehab-gradient flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-md">
          4
        </span>
        <HeartPulse size={22} style={{ color: "var(--accent)" }} />
        {t(lang, "treatment")}
      </h3>
      {record.weeks.length === 0 && (
        <p className="text-sm text-[var(--dim)]">No current or upcoming weeks yet.</p>
      )}
      {record.weeks.map((w) => {
        const status = weekStatus(w);
        return (
        <section key={w.id}
          className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-lg font-bold">{t(lang, "week")} {w.weekNumber}</h4>
            <span className="rounded-full px-2.5 py-1 text-xs font-bold" style={weekStatusStyle(status)}>
              {weekStatusLabel(status, lang)}
            </span>
          </div>
          <p className="text-sm text-[var(--dim)]">
            Start:{" "}
            {w.startDate ? fmtDateOnly(`${w.startDate}T00:00:00`) : t(lang, "notAddedYet")}
          </p>
          <div className="mt-2">
            <p className="text-sm font-semibold">Exercises</p>
            <p className="whitespace-pre-wrap text-base">
              {w.exercises || <span className="text-[var(--dim)]">{t(lang, "nothingWritten")}</span>}
            </p>
          </div>
          <div className="mt-2">
            <p className="text-sm font-semibold">Outcomes</p>
            <p className="whitespace-pre-wrap text-base">
              {w.outcomes || <span className="text-[var(--dim)]">{t(lang, "nothingWritten")}</span>}
            </p>
          </div>
          <div className="mt-2">
            <p className="text-sm font-semibold">Goals</p>
            <p className="whitespace-pre-wrap text-base">
              {w.goals || <span className="text-[var(--dim)]">{t(lang, "nothingWritten")}</span>}
            </p>
          </div>
          <MediaStrip token="" patientId={record.patient.id} media={w.media}
            targetKind="week" readOnly lang={lang} />
        </section>
        );
      })}
      </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Patient record page (doctor, editable)
// ---------------------------------------------------------------------------

function ExtrasPanel({ token, patientId, lang = "en" }: { token: string; patientId: number; lang?: string }) {
  const queryClient = useQueryClient();
  const extras = useQuery({
    queryKey: ["extras", patientId],
    queryFn: () => api.listPatientExtras({ token, patientId }),
  });
  const [error, setError] = useState<string | null>(null);
  const [sessDate, setSessDate] = useState("");
  const [sessNote, setSessNote] = useState("");
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["extras", patientId] });
    queryClient.invalidateQueries({ queryKey: ["record", patientId] });
  };
  const onErr = (e: unknown) =>
    setError(e instanceof Error ? e.message : UNKNOWN_ERROR);
  const addSess = useMutation({
    mutationFn: async () =>
      await api.addSession({ token, patientId, date: sessDate, note: sessNote.trim() }),
    onSuccess: () => { setSessDate(""); setSessNote(""); setError(null); invalidate(); },
    onError: onErr,
  });
  const delSess = useMutation({
    mutationFn: async (id: number) => await api.deleteSession({ token, patientId, sessionId: id }),
    onSuccess: invalidate, onError: onErr,
  });

  const data = extras.data;
  return (
    <div className="space-y-4">
      <section className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <h3 className="flex items-center gap-2.5 text-lg font-bold">
          <span className="rehab-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-md"><Pill size={16} /></span> Treatment sessions
        </h3>
        {data && data.sessions.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">No sessions recorded yet.</p>
        )}
        <ul className="mt-2 space-y-2">
          {data?.sessions.map((x) => (
            <li key={x.id} className="flex items-center gap-2 border-b border-[var(--border)] pb-2">
              <span className="flex-1 text-base">
                {fmtDateOnly(`${x.date}T00:00:00`)}{x.note ? ` — ${x.note}` : ""}
              </span>
              <ConfirmDeleteButton lang={lang} label="Delete"
                className="flex min-h-9 items-center gap-1 px-1 text-sm font-medium"
                style={{ color: "var(--danger)" }}
                disabled={delSess.isPending}
                onConfirm={() => delSess.mutate(x.id)} />
            </li>
          ))}
        </ul>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input type="date" {...FIELDS.addSession.date} aria-label="Session date"
            className={inputCls} value={sessDate} onChange={(e) => setSessDate(e.target.value)} />
          <input type="text" {...FIELDS.addSession.note} aria-label="Session note" placeholder="Enter a note (optional)"
            className={inputCls} value={sessNote} onChange={(e) => setSessNote(e.target.value)} />
          <button type="button" className={primaryBtn} disabled={!sessDate || addSess.isPending}
            onClick={() => addSess.mutate()}>
            <Plus size={18} /> Add Session
          </button>
        </div>
      </section>
      <ErrorNote message={error} />
    </div>
  );
}

function DeletePatientFlow({
  token, patientId, patientName, lang, onDeleted, onCancel,
}: {
  token: string; patientId: number; patientName: string; lang: string;
  onDeleted: () => void; onCancel: () => void;
}) {
  const [testCode, setTestCode] = useState<string | null>(null);
  const [emailNote, setEmailNote] = useState("");
  const [emailed, setEmailed] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const request = useMutation({
    mutationFn: async () => await api.requestDeletePatientCode({ token, patientId }),
    onSuccess: (r) => {
      setTestCode(r.testCode); setEmailNote(r.emailNote);
      setEmailed(r.emailed); setCode(""); setError(null);
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  const del = useMutation({
    mutationFn: async () => await api.deletePatient({ token, patientId, code: code.trim() }),
    onSuccess: onDeleted,
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });

  useEffect(() => {
    request.mutate();
    // The delete code is requested once, when this screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onCancel}>
        <ArrowLeft size={18} /> {t(lang, "back")}
      </button>
      <h2 className="text-2xl font-extrabold tracking-tight" style={{ color: "var(--danger)" }}>Delete Patient</h2>
      <section className="rounded-[var(--radius)] border-2 p-4"
        style={{ borderColor: "var(--danger)", background: "var(--danger-soft)" }}>
        <p className="font-semibold">This cannot be undone</p>
        <p className="mt-1 text-sm">
          Deleting removes {patientName} and ALL records, weeks and media. An OTP
          confirmation is required - a wrong OTP never deletes anything.
        </p>
        {testCode === null ? (
          <p className="mt-3 text-sm text-[var(--dim)]">
            {request.isPending ? "Loading..." : "The delete code could not be sent."}
          </p>
        ) : (
          <form className="mt-3 space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (code.trim().length !== 6) { setError("Enter the 6-digit code."); return; }
            del.mutate();
          }}>
            <OtpCodeArea code={testCode} emailed={emailed} lang={lang} emailNote={emailNote} />
            <OtpBoxesInput id="del-code" value={code} onChange={setCode} lang={lang} />
            <ErrorNote message={error} />
            {error && (
              <p className="text-sm font-medium" style={{ color: "var(--danger)" }}>
                Patient NOT deleted.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={dangerBtn} style={{ background: "var(--danger)" }}
                disabled={del.isPending}>
                {del.isPending ? "…" : "Delete Patient"}
              </button>
              <button type="button" className={ghostBtn} onClick={onCancel}>
                {t(lang, "cancel")}
              </button>
            </div>
            <OtpStepActions lang={lang}
              onResend={() => request.mutate()}
              resendPending={request.isPending}
              onEdit={onCancel} />
          </form>
        )}
        {testCode === null && <ErrorNote message={error} />}
      </section>
    </div>
  );
}

function PatientRecordPage({
  token, patientId, lang, onBack, onDeleted,
}: {
  token: string; patientId: number; lang: string;
  onBack: () => void; onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const record = useQuery({
    queryKey: ["record", patientId],
    queryFn: () => api.getPatientRecord({ token, patientId }),
  });
  const [editingDetails, setEditingDetails] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [view, setView] = useState<
    | { kind: "hub" }
    | { kind: "section"; section: "documentation" | "history" | "assessment" }
    | { kind: "weeks" }
    | { kind: "week"; weekId: number }
    | { kind: "weekForm"; weekId: number | null }
  >({ kind: "hub" });
  const [dName, setDName] = useState("");
  const [dPhone, setDPhone] = useState("");
  const [dAge, setDAge] = useState("");
  const [dGender, setDGender] = useState("");
  const [dCondition, setDCondition] = useState("");
  const [dDiagnosis, setDDiagnosis] = useState("");
  const [detailError, setDetailError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  const saveDetails = useMutation({
    mutationFn: async () =>
      await api.updatePatient({
        token, patientId, name: dName.trim(),
        phone: dPhone.trim(),
        age: dAge ? Number(dAge) : null, gender: dGender.trim(),
        condition: dCondition.trim(), diagnosis: dDiagnosis.trim(),
      }),
    onSuccess: () => {
      setEditingDetails(false);
      queryClient.invalidateQueries({ queryKey: ["record", patientId] });
      queryClient.invalidateQueries({ queryKey: ["patients"] });
    },
    onError: (e) => setDetailError(e instanceof Error ? e.message : "Save failed."),
  });

  if (record.isPending) return <ListSkeleton rows={4} />;
  if (record.error || !record.data) {
    return (
      <div className="space-y-3 py-6">
        <ErrorNote message={record.error instanceof Error ? record.error.message : "This record could not be opened."} />
        <button type="button" className={ghostBtn} onClick={onBack}>
          <ArrowLeft size={18} /> {t(lang, "back")}
        </button>
      </div>
    );
  }
  const data = record.data;
  const p = data.patient;

  if (showDelete) {
    return (
      <DeletePatientFlow token={token} patientId={patientId} patientName={p.name}
        lang={lang} onDeleted={onDeleted} onCancel={() => setShowDelete(false)} />
    );
  }

  if (view.kind === "section") {
    const section = data.sections.find((s) => s.kind === view.section);
    const idx = data.sections.findIndex((s) => s.kind === view.section);
    return (
      <SectionScreen
        key={`${view.section}-${patientId}`}
        token={token} patientId={patientId} patientName={p.name}
        kind={view.section}
        initialText={section?.text ?? ""}
        media={section?.media ?? []}
        lang={lang} number={idx + 1}
        onBack={() => setView({ kind: "hub" })}
      />
    );
  }

  if (view.kind === "weeks") {
    return (
      <div className="space-y-4">
        <button type="button" className={ghostBtn} onClick={() => setView({ kind: "hub" })}>
          <ArrowLeft size={18} /> {t(lang, "back")}
        </button>
        <h2 className="flex items-center gap-2.5 text-2xl font-extrabold tracking-tight">
          <span className="rehab-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] text-base font-bold text-white shadow-md">
            4
          </span>
          <HeartPulse size={22} style={{ color: "var(--accent)" }} />
          Treatment Plan
        </h2>
        <p className="text-sm text-[var(--dim)]">Patient: {p.name}</p>
        {data.weeks.length === 0 && (
          <p className="text-sm text-[var(--dim)]">
            No weeks yet. Add Week 1 to start the treatment plan.
          </p>
        )}
        <ul className="space-y-3">
          {data.weeks.map((w) => {
            const status = weekStatus(w);
            return (
              <li key={w.id}>
                <button type="button"
                  className="rehab-card flex w-full items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-left"
                  onClick={() => setView({ kind: "week", weekId: w.id })}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold">
                      {t(lang, "week")} {w.weekNumber}
                    </span>
                    <span className="block text-sm text-[var(--dim)]">
                      {w.startDate
                        ? `Start: ${fmtDateOnly(`${w.startDate}T00:00:00`)}`
                        : "Not added yet"}
                    </span>
                  </span>
                  <span className="rounded-full px-2.5 py-1 text-xs font-bold"
                    style={weekStatusStyle(status)}>
                    {weekStatusLabel(status, lang)}
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className={`${primaryBtn} w-full py-3.5`}
          onClick={() => setView({ kind: "weekForm", weekId: null })}>
          <Plus size={19} /> Add Week
        </button>
      </div>
    );
  }

  if (view.kind === "week") {
    const week = data.weeks.find((w) => w.id === view.weekId);
    if (week) {
      return (
        <WeekDetailScreen token={token} patientId={patientId} patientName={p.name}
          week={week} lang={lang}
          onBack={() => setView({ kind: "weeks" })}
          onEdit={() => setView({ kind: "weekForm", weekId: week.id })} />
      );
    }
  }

  if (view.kind === "weekForm") {
    const week = view.weekId != null
      ? data.weeks.find((w) => w.id === view.weekId) ?? null
      : null;
    const nextWeekNumber =
      data.weeks.reduce((max, w) => Math.max(max, w.weekNumber), 0) + 1;
    return (
      <WeekFormScreen
        key={view.weekId ?? "new"}
        token={token} patientId={patientId} week={week}
        nextWeekNumber={nextWeekNumber} lang={lang}
        onBack={() => setView(week ? { kind: "week", weekId: week.id } : { kind: "weeks" })}
        onSaved={() => setView({ kind: "weeks" })}
      />
    );
  }

  return (
    <div className="space-y-4">
      <button type="button" className={ghostBtn} onClick={onBack}>
        <ArrowLeft size={18} /> {t(lang, "patients")}
      </button>
      <div className="flex items-center gap-3">
        <button type="button" aria-label="Change patient photo"
          disabled={photoBusy}
          onClick={() => photoInput.current?.click()} className="relative shrink-0"
          style={photoBusy ? { opacity: 0.55 } : undefined}>
          <Avatar url={p.photoUrl} name={p.name} size={64} />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full text-white"
            style={{ background: "var(--accent)" }}>
            <Camera size={13} />
          </span>
        </button>
        <input ref={photoInput} type="file" accept="image/*" className="hidden"
          aria-label="Patient photo from camera or gallery"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            // Checked on the device first (pictures only), and a
            // failed upload shows its real error — never a silent no-op.
            const bad = imageFileError(f);
            if (bad) { setPhotoError(bad); return; }
            setPhotoError(null);
            setPhotoBusy(true);
            void (async () => {
              try {
                const { dataBase64, mimeType } = await fileToBase64(f);
                await api.setPatientPhoto({ token, patientId, dataBase64, mimeType });
                queryClient.invalidateQueries({ queryKey: ["record", patientId] });
                queryClient.invalidateQueries({ queryKey: ["patients"] });
              } catch (err) {
                setPhotoError(err instanceof Error ? err.message : UNKNOWN_ERROR);
              } finally {
                setPhotoBusy(false);
              }
            })();
          }} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-2xl font-extrabold tracking-tight">{p.name}</h2>
          <p className="text-sm text-[var(--dim)]">
            {[p.age != null ? `Age ${p.age}` : "", p.gender, p.phone]
              .filter(Boolean).join(" - ")}
          </p>
        </div>
      </div>
      {(p.condition || p.diagnosis) && (
        <div className="space-y-0.5 text-base">
          {p.condition && <p>Condition: <span className="font-medium">{p.condition}</span></p>}
          {p.diagnosis && <p>Diagnosis: <span className="font-medium">{p.diagnosis}</span></p>}
        </div>
      )}
      <ErrorNote message={photoError} />
      {!editingDetails ? (
        <button type="button" className={ghostBtn}
          onClick={() => {
            setDName(p.name); setDPhone(p.phone);
            setDAge(p.age != null ? String(p.age) : "");
            setDGender(p.gender); setDCondition(p.condition);
            setDDiagnosis(p.diagnosis);
            setEditingDetails(true);
          }}>
          Edit patient details
        </button>
      ) : (
        <form className="space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (dName.trim().length < 2) { setDetailError("Enter the patient's name."); return; }
            // A too-short phone is a warning, never a silent blank: the
            // number links the patient's own account, so it must be the
            // full number or deliberately cleared.
            if (dPhone.trim() !== "" && dPhone.replace(/\D/g, "").length < 7) {
              setDetailError("That phone number looks too short — enter the full number, or clear the field to remove it.");
              return;
            }
            saveDetails.mutate();
          }}>
          <div>
            <label className={labelCls} htmlFor="pd-name">Name</label>
            <input id="pd-name" {...FIELDS.updatePatient.name} className={inputCls} value={dName} placeholder="Enter patient name" onChange={(e) => setDName(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <PhoneInput id="pd-phone" label="Phone (patient account links by this number)" value={dPhone} onChange={setDPhone}
                fieldProps={FIELDS.updatePatient.phone} placeholder="Enter phone number" />
            </div>
            <div>
              <label className={labelCls} htmlFor="pd-age">Age</label>
              <input id="pd-age" {...FIELDS.updatePatient.age} type="number" className={inputCls} value={dAge} placeholder="Enter age" onChange={(e) => setDAge(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pd-gender">Gender</label>
              <select id="pd-gender" className={inputCls} value={dGender}
                onChange={(e) => setDGender(e.target.value)}>
                <option value="">Select gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="pd-condition">Condition</label>
              <input id="pd-condition" {...FIELDS.updatePatient.condition} className={inputCls} value={dCondition} placeholder="e.g. Neck pain" onChange={(e) => setDCondition(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pd-diagnosis">Diagnosis</label>
              <input id="pd-diagnosis" {...FIELDS.updatePatient.diagnosis} className={inputCls} value={dDiagnosis} placeholder="e.g. Cervical strain" onChange={(e) => setDDiagnosis(e.target.value)} />
            </div>
          </div>
          <ErrorNote message={detailError} />
          <div className="flex gap-2">
            <button type="submit" className={primaryBtn} disabled={saveDetails.isPending}>
              {saveDetails.isPending ? "…" : t(lang, "save")}
            </button>
            <button type="button" className={ghostBtn} onClick={() => setEditingDetails(false)}>
              {t(lang, "cancel")}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
      <ul className="space-y-3">
        {data.sections.map((s, idx) => {
          const meta = SECTION_META.find((m) => m.kind === s.kind);
          const Icon = meta?.icon ?? FileText;
          return (
            <li key={s.kind}>
              <button type="button"
                className="rehab-card flex w-full items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-4 text-left"
                onClick={() =>
                  setView({
                    kind: "section",
                    section: s.kind as "documentation" | "history" | "assessment",
                  })}>
                <span className="rehab-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] text-base font-bold text-white shadow-md">
                  {idx + 1}
                </span>
                <Icon size={20} style={{ color: "var(--accent)" }} />
                <span className="min-w-0 flex-1 text-base font-semibold">
                  {t(lang, meta?.labelKey ?? "documentation")}
                </span>
                <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
              </button>
            </li>
          );
        })}
      </ul>
      <ul className="space-y-3">
        <li>
          <button type="button"
            className="rehab-card flex w-full items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-4 text-left"
            onClick={() => setView({ kind: "weeks" })}>
            <span className="rehab-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-[14px] text-base font-bold text-white shadow-md">
              4
            </span>
            <HeartPulse size={20} style={{ color: "var(--accent)" }} />
            <span className="min-w-0 flex-1 text-base font-semibold">
              Treatment Plan - Weeks
            </span>
            <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
          </button>
        </li>
      </ul>
      </div>

      <ExtrasPanel token={token} patientId={patientId} lang={lang} />

      <button type="button" className={`${dangerBtn} w-full`}
        style={{ background: "var(--danger)" }}
        onClick={() => setShowDelete(true)}>
        <Trash2 size={18} /> Delete Patient
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

const BACKUP_BANNER_KEY = "rehab.backupBannerSeen";

function DoctorHome({
  token, user, lang, openPatient, onOpenSettings, onOpenPatients, onAddPatient,
}: {
  token: string; user: User; lang: string; openPatient: (id: number) => void;
  onOpenSettings: () => void; onOpenPatients: () => void; onAddPatient: () => void;
}) {
  const queryClient = useQueryClient();
  const home = useQuery({
    queryKey: ["doctor-home"],
    queryFn: () => api.getDoctorHome({ token }),
  });
  const backups = useQuery({
    queryKey: ["backups"],
    queryFn: () => api.listBackups({ token }),
  });
  const [bannerSeen, setBannerSeen] = useState(
    () => sessionStorage.getItem(BACKUP_BANNER_KEY) === "1",
  );
  const d = home.data;
  // Backup is due when there is no backup yet, or the newest one is older
  // than the chosen frequency. The reminder shows once, then stays gone
  // until the next due date.
  let backupDue = false;
  if (backups.data) {
    const newest = backups.data.backups[0];
    if (!newest) {
      backupDue = true;
    } else {
      const ageMs = Date.now() - new Date(newest.createdAt).getTime();
      const limitMs =
        user.backupFrequency === "daily"
          ? 24 * 3600 * 1000
          : user.backupFrequency === "monthly"
            ? 30 * 24 * 3600 * 1000
            : 7 * 24 * 3600 * 1000;
      backupDue = ageMs > limitMs;
    }
  }
  const dismissBanner = () => {
    sessionStorage.setItem(BACKUP_BANNER_KEY, "1");
    setBannerSeen(true);
  };
  const backupNowMut = useMutation({
    mutationFn: async () => await api.backupNow({ token }),
    onSuccess: () => {
      dismissBanner();
      queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
    onError: () => onOpenSettings(),
  });
  const displayName = doctorDisplayName(user.name);
  return (
    <div className="space-y-5">
      <div className="rehab-gradient relative overflow-hidden rounded-[var(--radius)] p-5 text-white"
        style={{ boxShadow: "var(--shadow-lift)" }}>
        <span aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10" />
        <span aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 right-16 h-32 w-32 rounded-full bg-white/10" />
        <span aria-hidden="true" className="hero-sheen" />
        <div className="relative flex items-center gap-3.5">
          <Avatar url={user.photoUrl} name={user.name} size={54} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[22px] font-extrabold leading-snug">
              {t(lang, "greeting")}, {displayName}
            </h2>
            <p className="truncate text-sm text-white/80">
              {user.clinic ? `${user.clinic} · ` : ""}Your clinic records, in one safe place.
            </p>
          </div>
        </div>
      </div>
      {backupDue && !bannerSeen && (
        <button
          type="button"
          className="rehab-card flex w-full items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-left"
          disabled={backupNowMut.isPending}
          onClick={() => backupNowMut.mutate()}
        >
          <span className="rehab-gradient flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white">
            <CloudUpload size={20} />
          </span>
          <span className="min-w-0 flex-1 text-sm font-medium">{t(lang, "backupDue")}</span>
          <span className="shrink-0 text-sm font-semibold" style={{ color: "var(--accent)" }}>
            {backupNowMut.isPending ? "…" : t(lang, "backupNow")}
          </span>
        </button>
      )}
      <section>
        <h3 className="flex items-center gap-2.5 text-lg font-bold">
          <span className="rehab-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white">
            <CalendarClock size={17} />
          </span>
          Today
        </h3>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Your clinic at a glance, and your most recent patients.
        </p>
        {d && (
          <div className="stagger mt-3 grid grid-cols-2 gap-2.5">
            <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-3 py-3 text-center">
              <p className="text-2xl font-extrabold" style={{ color: "var(--accent-strong)" }}>{d.patientCount}</p>
              <p className="text-xs font-semibold text-[var(--dim)]">{t(lang, "patients")}</p>
            </div>
            <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-3 py-3 text-center">
              <p className="text-2xl font-extrabold" style={{ color: "var(--accent-strong)" }}>{d.sessionCount}</p>
              <p className="text-xs font-semibold text-[var(--dim)]">Sessions</p>
            </div>
          </div>
        )}
        <p className="mt-3 text-sm font-semibold">Recent patients</p>
        {d && d.recentPatients.length === 0 && (
          <div className="mt-2 flex items-center gap-3 rounded-[var(--radius)] bg-[var(--surface-alt)] p-4">
            <Users size={22} className="shrink-0" style={{ color: "var(--accent)" }} />
            <p className="text-sm text-[var(--dim)]">{t(lang, "noPatients")}</p>
          </div>
        )}
        <ul className="stagger mt-2 space-y-2">
          {d?.recentPatients.map((p) => (
            <li key={p.id}>
              <button type="button"
                className="flex w-full items-center gap-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-3 py-2 text-left"
                onClick={() => openPatient(p.id)}>
                <Avatar url={p.photoUrl} name={p.name} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium">{p.name}</span>
                  {p.condition && <span className="block truncate text-sm text-[var(--dim)]">{p.condition}</span>}
                </span>
                <ChevronRight size={18} className="text-[var(--dim)]" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="text-lg font-bold">Quick Actions</h3>
        <div className="mt-2.5 grid grid-cols-2 gap-3">
          <button type="button"
            className="rehab-gradient btn-gradient flex min-h-[104px] flex-col items-start justify-between gap-3 rounded-[var(--radius)] p-4 text-left text-white hover:brightness-110"
            onClick={onAddPatient}>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/20">
              <Plus size={20} />
            </span>
            <span className="text-base font-bold leading-tight">Add New Patient</span>
          </button>
          <button type="button"
            className="rehab-card flex min-h-[104px] flex-col items-start justify-between gap-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-left"
            onClick={onOpenPatients}>
            <span className="rehab-gradient flex h-10 w-10 items-center justify-center rounded-2xl text-white">
              <Users size={20} />
            </span>
            <span className="text-base font-bold leading-tight text-[var(--text)]">My Patients</span>
          </button>
        </div>
      </section>
    </div>
  );
}

function PatientsTab({
  token, lang, openPatient, addSignal,
}: {
  token: string; lang: string; openPatient: (id: number) => void; addSignal: number;
}) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ["patients"],
    queryFn: () => api.listPatients({ token }),
  });
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("");
  const [condition, setCondition] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addPhotoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (addSignal > 0) setShowAdd(true);
  }, [addSignal]);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const add = useMutation({
    mutationFn: async () => {
      const r = await api.addPatient({
        token, name: name.trim(),
        phone: phone.trim(),
        age: age ? Number(age) : null, gender: gender.trim(),
        condition: condition.trim(), diagnosis: diagnosis.trim(),
      });
      let photoError: string | null = null;
      if (photoFile) {
        // A failed photo upload is reported, never swallowed: the
        // patient is saved, and the real error is shown on their record.
        try {
          const { dataBase64, mimeType } = await fileToBase64(photoFile);
          await api.setPatientPhoto({ token, patientId: r.id, dataBase64, mimeType });
        } catch (err) {
          photoError = err instanceof Error ? err.message : "The photo could not be uploaded.";
        }
      }
      return { ...r, photoError };
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["patients"] });
      queryClient.invalidateQueries({ queryKey: ["doctor-home"] });
      if (r.photoError) {
        // Stay on the form with the real error visible — the patient is
        // in the list below and the photo can be retried from there.
        setError(`Patient saved, but the photo was not uploaded: ${r.photoError} Open the patient from the list to add the photo.`);
        return;
      }
      setShowAdd(false);
      setName(""); setPhone(""); setAge(""); setGender(""); setCondition("");
      setDiagnosis(""); setPhotoFile(null);
      openPatient(r.id);
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  const patients = (list.data?.patients ?? []).filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-extrabold tracking-tight">{t(lang, "myPatients")}</h2>
      <div className="relative">
        <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
        <input aria-label={t(lang, "searchPatients")} placeholder={t(lang, "searchPatients")}
          className={`${inputCls} pl-11`} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {list.isPending && <ListSkeleton rows={4} />}
      {list.data && patients.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[var(--radius)] bg-[var(--surface-alt)] px-4 py-10 text-center">
          <span className="rehab-gradient flex h-12 w-12 items-center justify-center rounded-full text-white">
            <Users size={22} />
          </span>
          <p className="text-sm text-[var(--dim)]">
            {search.trim() ? t(lang, "noResults") : t(lang, "noPatients")}
          </p>
        </div>
      )}
      <ul className="stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {patients.map((p) => (
          <li key={p.id}>
            <button type="button"
              className="rehab-card flex w-full items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-left"
              onClick={() => openPatient(p.id)}>
              <Avatar url={p.photoUrl} name={p.name} size={48} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold">{p.name}</span>
                {(p.condition || p.diagnosis) && (
                  <span className="block truncate text-sm text-[var(--dim)]">
                    {[p.condition, p.diagnosis].filter(Boolean).join(" - ")}
                  </span>
                )}
              </span>
              <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className={`${primaryBtn} w-full py-3.5 text-lg`}
        onClick={() => setShowAdd((v) => !v)}>
        <Plus size={20} /> {t(lang, "addNewPatient")}
      </button>
      {showAdd && (
        <form className="expand-in space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) { setError("Enter the patient's name."); return; }
            if (phone.trim() !== "" && phone.replace(/\D/g, "").length < 7) {
              setError("That phone number looks too short — enter the full number, or clear the field to leave it empty.");
              return;
            }
            add.mutate();
          }}>
          <div>
            {/* Photo picker: only the round photo with a camera badge —
                no label, no text, no separate upload button. Tapping
                the photo opens the picker; tapping again replaces it. */}
            <button type="button" aria-label="Add patient photo"
              className="relative"
              onClick={() => addPhotoInput.current?.click()}>
              {photoPreview ? (
                <img src={photoPreview} alt=""
                  className="h-16 w-16 rounded-full object-cover shadow-md ring-2 ring-white/70" />
              ) : (
                <Avatar url={null} name={name || "?"} size={64} />
              )}
              <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full text-white"
                style={{ background: "var(--accent)" }}>
                <Camera size={13} />
              </span>
            </button>
            <input ref={addPhotoInput} type="file" accept="image/*" className="hidden"
              aria-label="Patient photo"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = "";
                if (f) {
                  const bad = imageFileError(f);
                  if (bad) { setError(bad); return; }
                }
                setPhotoFile(f);
              }} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ap-name">Full Name</label>
            <input id="ap-name" {...FIELDS.addPatient.name} className={inputCls} value={name} placeholder="Enter patient name" onChange={(e) => setName(e.target.value)} />
          </div>
          <PhoneInput id="ap-phone" label="Phone Number" value={phone} onChange={setPhone}
            fieldProps={FIELDS.addPatient.phone} placeholder="Enter phone number" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="ap-age">Age</label>
              <input id="ap-age" {...FIELDS.addPatient.age} type="number" className={inputCls} value={age} placeholder="Enter age" onChange={(e) => setAge(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ap-gender">Gender</label>
              <select id="ap-gender" className={inputCls} value={gender}
                onChange={(e) => setGender(e.target.value)}>
                <option value="">Select gender</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>
          {/* Form errors sit directly under the Age / Gender row, inside
              the form's own padding: a full-width, left-aligned line that
              never touches the card's border on either side. */}
          {error && (
            <p dir="ltr" role="alert"
              className="pop-in flex w-full items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-sm font-medium"
              style={{
                background: "var(--danger-soft)", color: "var(--danger)",
                borderColor: "var(--danger)",
              }}>
              <CircleAlert size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
            </p>
          )}
          <div>
            <label className={labelCls} htmlFor="ap-condition">Condition</label>
            <input id="ap-condition" {...FIELDS.addPatient.condition} className={inputCls} value={condition} placeholder="e.g. Neck pain" onChange={(e) => setCondition(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ap-diagnosis">Diagnosis</label>
            <input id="ap-diagnosis" {...FIELDS.addPatient.diagnosis} className={inputCls} value={diagnosis} placeholder="e.g. Cervical strain" onChange={(e) => setDiagnosis(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <button type="submit" className={primaryBtn} disabled={add.isPending}>
              {add.isPending ? "…" : t(lang, "addPatient")}
            </button>
            <button type="button" className={ghostBtn} onClick={() => setShowAdd(false)}>
              {t(lang, "cancel")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function PatientHome({ token, lang }: { token: string; lang: string }) {
  const [showQueries, setShowQueries] = useState(false);
  const mine = useQuery({
    queryKey: ["my-record"],
    queryFn: () => api.getMyRecord({ token }),
  });
  if (mine.isPending) return <ListSkeleton rows={4} />;
  if (mine.error) {
    return <ErrorNote message={mine.error instanceof Error ? mine.error.message : "Your record could not be loaded."} />;
  }
  const record = mine.data?.record;
  if (!record) {
    return (
      <div className="space-y-3 py-6 text-center">
        <Stethoscope size={44} className="mx-auto" style={{ color: "var(--accent)" }} />
        <h2 className="text-xl font-extrabold tracking-tight">{t(lang, "myRecord")}</h2>
        <p className="text-sm text-[var(--dim)]">
          Your record is not linked yet. Ask your doctor to add you as a patient with this phone number.
        </p>
        <button type="button"
          className="rehab-card inline-flex items-center justify-center gap-2 rounded-full bg-[var(--surface)] px-5 py-3 text-base font-semibold text-[var(--text)]"
          onClick={() => setShowQueries(true)}>
          <MessageCircleQuestion size={19} style={{ color: "var(--accent)" }} /> {t(lang, "queries")}
        </button>
        {showQueries && (
          <QueriesDialog lang={lang} onClose={() => setShowQueries(false)} />
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="rehab-gradient relative overflow-hidden rounded-[var(--radius)] p-5 text-white"
        style={{ boxShadow: "var(--shadow-lift)" }}>
        <span aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10" />
        <span aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 right-16 h-32 w-32 rounded-full bg-white/10" />
        <div className="relative">
          <h2 className="text-2xl font-extrabold tracking-tight">My Treatment</h2>
          <p className="mt-2.5 text-base">
            {t(lang, "yourDoctor")}:{" "}
            <span className="font-bold">{doctorDisplayName(record.doctorName)}</span>
          </p>
        </div>
      </div>
      <RecordReadOnly record={record} lang={lang} />
      <button type="button"
        className="rehab-card flex w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--surface)] px-5 py-3.5 text-base font-semibold text-[var(--text)]"
        onClick={() => setShowQueries(true)}>
        <MessageCircleQuestion size={19} style={{ color: "var(--accent)" }} /> {t(lang, "queries")}
      </button>
      {showQueries && (
        <QueriesDialog lang={lang} onClose={() => setShowQueries(false)} />
      )}
    </div>
  );
}

function ProfileTab({
  token, user, lang, onUserChange,
}: {
  token: string; user: User; lang: string; onUserChange: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [qualification, setQualification] = useState(user.qualification);
  const [clinic, setClinic] = useState(user.clinic);
  const [timings, setTimings] = useState(user.timings);
  const [bio, setBio] = useState(user.bio);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: async () =>
      await api.updateProfile({
        token, name: name.trim(), email: email.trim(),
        qualification: qualification.trim(), clinic: clinic.trim(),
        timings: timings.trim(), bio: bio.trim(),
      }),
    onSuccess: () => {
      setOk("Profile saved.");
      queryClient.invalidateQueries({ queryKey: ["me"] });
      onUserChange();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Save failed."),
  });
  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-extrabold tracking-tight">
        {user.role === "doctor" ? "Doctor Profile" : t(lang, "profile")}
      </h2>
      <div className="rehab-card flex items-center gap-3.5 rounded-[var(--radius)] p-4"
        style={{ background: "var(--gradient-soft)" }}>
        <button type="button" aria-label="Change profile photo"
          onClick={() => photoInput.current?.click()} className="relative">
          <Avatar url={user.photoUrl} name={user.name} size={72} />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full text-white"
            style={{ background: "var(--accent)" }}>
            <Camera size={13} />
          </span>
        </button>
        <input ref={photoInput} type="file" accept="image/*" className="hidden"
          aria-label="Profile photo from camera or gallery"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const bad = imageFileError(f);
            if (bad) { setError(bad); return; }
            setError(null);
            setPhotoBusy(true);
            void (async () => {
              try {
                const { dataBase64, mimeType } = await fileToBase64(f);
                await api.setMyPhoto({ token, dataBase64, mimeType });
                setOk(t(lang, "photoUpdated"));
                queryClient.invalidateQueries({ queryKey: ["me"] });
                onUserChange();
              } catch (err) {
                setError(err instanceof Error ? err.message : UNKNOWN_ERROR);
              } finally {
                setPhotoBusy(false);
              }
            })();
          }} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold">{user.name}</p>
          <p className="truncate text-sm capitalize text-[var(--dim)]">
            {user.role} · {user.status} · {user.duration === "lifetime" ? "Lifetime" : user.duration}
          </p>
          <p className="truncate text-sm text-[var(--dim)]">{user.phone}</p>
          {photoBusy && (
            <p className="text-sm font-medium" style={{ color: "var(--accent)" }}>
              {t(lang, "uploading")}
            </p>
          )}
        </div>
      </div>
      {user.role === "doctor" && (user.qualification || user.clinic || user.timings || user.bio) && (
        <section className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
          <h3 className="text-base font-bold">Saved doctor details</h3>
          <dl className="mt-2 space-y-1.5 text-base">
            {user.qualification && (
              <div className="flex gap-2"><dt className="w-28 shrink-0 text-[var(--dim)]">Qualification</dt><dd className="min-w-0 flex-1">{user.qualification}</dd></div>
            )}
            {user.clinic && (
              <div className="flex gap-2"><dt className="w-28 shrink-0 text-[var(--dim)]">Clinic</dt><dd className="min-w-0 flex-1">{user.clinic}</dd></div>
            )}
            {user.timings && (
              <div className="flex gap-2"><dt className="w-28 shrink-0 text-[var(--dim)]">Timings</dt><dd className="min-w-0 flex-1">{user.timings}</dd></div>
            )}
            {user.bio && (
              <div className="flex gap-2"><dt className="w-28 shrink-0 text-[var(--dim)]">Bio</dt><dd className="min-w-0 flex-1 whitespace-pre-wrap">{user.bio}</dd></div>
            )}
          </dl>
        </section>
      )}
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length < 2) { setError("Enter your full name."); return; }
        save.mutate();
      }}>
        <div>
          <label className={labelCls} htmlFor="pf-name">{t(lang, "name")}</label>
          <input id="pf-name" {...FIELDS.updateProfile.name} className={inputCls} value={name} placeholder="Enter your full name" onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="pf-email">{t(lang, "email")}</label>
          <input id="pf-email" {...FIELDS.updateProfile.email} className={inputCls} value={email} inputMode="email" placeholder="Enter your email address" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setEmail(e.target.value.toLowerCase())} />
        </div>
        {user.role === "doctor" && (
          <>
            <div>
              <label className={labelCls} htmlFor="pf-qual">Qualification</label>
              <input id="pf-qual" {...FIELDS.updateProfile.qualification} className={inputCls} value={qualification} placeholder="e.g. DPT" onChange={(e) => setQualification(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pf-clinic">Clinic</label>
              <input id="pf-clinic" {...FIELDS.updateProfile.clinic} className={inputCls} value={clinic} placeholder="Enter your clinic name" onChange={(e) => setClinic(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pf-timings">Timings</label>
              <input id="pf-timings" {...FIELDS.updateProfile.timings} className={inputCls} value={timings} placeholder="e.g. Mon-Sat, 5-9 PM" onChange={(e) => setTimings(e.target.value)} />
            </div>
            <div>
              <label className={labelCls} htmlFor="pf-bio">Bio</label>
              <textarea id="pf-bio" {...FIELDS.updateProfile.bio} className={`${inputCls} min-h-24`} value={bio} placeholder="About the doctor..." onChange={(e) => setBio(e.target.value)} />
            </div>
          </>
        )}
        <ErrorNote message={error} />
        <OkNote message={ok} />
        <button type="submit" className={primaryBtn} disabled={save.isPending}>
          {save.isPending ? "…" : user.role === "doctor" ? "Save Profile" : t(lang, "save")}
        </button>
      </form>
      {user.role === "doctor" && (
        <p className="text-xs text-[var(--dim)]">
          Patients only ever see your name — never your photo, qualification or contact details.
        </p>
      )}
    </div>
  );
}

function BackupPanel({
  token, user,
}: {
  token: string; user: User; lang: string; onUserChange: () => void;
}) {
  // The Cloud Backup section shows one thing only: when the last
  // backup happened. Backups themselves (manual, and the automatic
  // daily / weekly / monthly schedule) keep running behind the scenes
  // exactly as before — there is just no list, frequency picker,
  // restore or delete control here any more.
  const backups = useQuery({
    queryKey: ["backups"],
    queryFn: () => api.listBackups({ token }),
    enabled: user.role === "doctor",
  });
  if (user.role !== "doctor") return null;
  const lastBackup = backups.data?.backups[0];
  return (
    <section className="space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <h3 className="flex items-center gap-2.5 text-lg font-bold">
        <span className="rehab-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-md">
          <CloudUpload size={16} />
        </span>
        Cloud Backup
      </h3>
      <p className="text-sm text-[var(--dim)]">
        Last Backup:{" "}
        {user.lastBackupAt
          ? fmtDateTime(user.lastBackupAt)
          : lastBackup
            ? fmtDateTime(lastBackup.createdAt)
            : "No backup yet"}
      </p>
    </section>
  );
}

// Admin's Patients tab: a read-only overview of every patient in the system,
// with the doctor who owns each record. Records themselves stay private to
// their own doctor — the Admin sees the list only, never the record content.
function AdminPatientsTab({ token, lang }: { token: string; lang: string }) {
  const [search, setSearch] = useState("");
  const list = useQuery({
    queryKey: ["admin-patients"],
    queryFn: () => api.adminListPatients({ token }),
  });
  const q = search.trim().toLowerCase();
  const patients = (list.data?.patients ?? []).filter(
    (p) => p.name.toLowerCase().includes(q) || p.doctorName.toLowerCase().includes(q),
  );
  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-extrabold tracking-tight">{t(lang, "patients")}</h2>
      <div className="relative">
        <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
        <input aria-label={t(lang, "searchPatients")} placeholder={t(lang, "searchPatients")}
          className={`${inputCls} pl-11`} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {list.isPending && <ListSkeleton rows={4} />}
      {list.data && patients.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[var(--radius)] bg-[var(--surface-alt)] px-4 py-10 text-center">
          <span className="rehab-gradient flex h-12 w-12 items-center justify-center rounded-full text-white">
            <Users size={22} />
          </span>
          <p className="text-sm text-[var(--dim)]">
            {q ? t(lang, "noResults") : "No patients yet. Patients appear here once a doctor adds them."}
          </p>
        </div>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {patients.map((p) => (
          <li key={p.id}
            className="rehab-card flex min-w-0 items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5">
            <Avatar url={p.photoUrl} name={p.name} size={48} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-semibold">{p.name}</span>
              {/* No condition / diagnosis here: the Admin sees who owns
                  the record, never what is inside it. */}
              <span className="block truncate text-xs text-[var(--dim)]">
                {doctorDisplayName(p.doctorName)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-[var(--dim)]">
        To open a patient's full record, use View details on their doctor in the Admin Panel below.
      </p>
    </div>
  );
}

// The full records of ONE doctor's patients, fetched only when the
// owner opens "View Records of Patient" on that doctor's detail view.
// The server returns that doctor's patients only — nobody else's.
function AdminDoctorRecords({
  token, doctorId, lang,
}: {
  token: string; doctorId: number; lang: string;
}) {
  const records = useQuery({
    queryKey: ["admin-doctor-records", doctorId],
    queryFn: () => api.adminDoctorRecords({ token, doctorId }),
  });
  if (records.isPending) return <ListSkeleton rows={3} />;
  if (records.isError) {
    return (
      <p className="text-sm" style={{ color: "var(--danger)" }}>
        {records.error instanceof Error ? records.error.message : "Could not load the records."}
      </p>
    );
  }
  const list = records.data?.records ?? [];
  if (list.length === 0) {
    return <p className="text-sm text-[var(--dim)]">This doctor has no patients yet.</p>;
  }
  return (
    <div className="space-y-8">
      {list.map((r) => (
        <div key={r.patient.id} className="expand-in">
          <RecordReadOnly record={r} lang={lang} heading={`${r.patient.name} — full record`} />
        </div>
      ))}
    </div>
  );
}

function AdminPanel({ token, lang = "en" }: { token: string; lang?: string }) {
  const queryClient = useQueryClient();
  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api.adminListUsers({ token }),
  });
  const logs = useQuery({
    queryKey: ["admin-logs"],
    queryFn: () => api.adminLoginLogs({ token, limit: 200 }),
  });
  const patientsQ = useQuery({
    queryKey: ["admin-patients"],
    queryFn: () => api.adminListPatients({ token }),
  });
  // Which doctor's detail view is open, and whether its patient records
  // have been opened too. Records stay hidden until the owner taps
  // "View Records of Patient" — opening a detail view alone shows no
  // record content.
  const [detailDoctorId, setDetailDoctorId] = useState<number | null>(null);
  const [showRecords, setShowRecords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okNote, setOkNote] = useState<string | null>(null);
  const [logSearch, setLogSearch] = useState("");
  const [logFilter, setLogFilter] = useState("all");
  // Every account-changing tap first lands here as a pending action and
  // only runs after the Admin confirms it in the dialog below.
  const [pendingAction, setPendingAction] = useState<
    | { userId: number; name: string; kind: "status"; action: "approve" | "reject" | "block" | "unblock"; label: string }
    | { userId: number; name: string; kind: "duration"; durationKey: "lifetime" | "7days" | "1month" | "6months"; label: string }
    | null
  >(null);
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    queryClient.invalidateQueries({ queryKey: ["admin-logs"] });
  };
  const setStatus = useMutation({
    mutationFn: async (v: { userId: number; action: "approve" | "reject" | "block" | "unblock" }) =>
      await api.adminSetUserStatus({ token, userId: v.userId, action: v.action }),
    onSuccess: (_r, v) => {
      const name = allUsers.find((u) => u.id === v.userId)?.name ?? "Account";
      setOkNote(
        v.action === "approve" ? `${name} approved — the account is active now.`
        : v.action === "reject" ? `${name}'s sign-up was rejected.`
        : v.action === "block" ? `${name} is blocked.`
        : `${name} is active again.`,
      );
      setError(null);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  const setDuration = useMutation({
    mutationFn: async (v: { userId: number; durationKey: "lifetime" | "7days" | "1month" | "6months" }) =>
      await api.adminSetDuration({ token, userId: v.userId, durationKey: v.durationKey }),
    onSuccess: (_r, v) => {
      const name = allUsers.find((u) => u.id === v.userId)?.name ?? "Account";
      const label = v.durationKey === "lifetime" ? "Lifetime" : v.durationKey === "7days" ? "7 Days" : v.durationKey === "1month" ? "1 Month" : "6 Months";
      setOkNote(`${name}'s duration is now ${label}.`);
      setError(null);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : UNKNOWN_ERROR),
  });
  const statusStyle = (s: string) =>
    s === "active"
      ? { background: "var(--accent-soft)", color: "var(--accent-strong)" }
      : s === "pending"
        ? { background: "var(--warn-soft)", color: "var(--warn)" }
        : { background: "var(--danger-soft)", color: "var(--danger)" };
  const durationKeyOf = (u: { duration: string }): "lifetime" | "7days" | "1month" | "6months" =>
    u.duration === "7 days"
      ? "7days"
      : u.duration === "1 month"
        ? "1month"
        : u.duration === "6 months"
          ? "6months"
          : "lifetime";
  const durationLabel = (u: { duration: string }) =>
    u.duration === "lifetime"
      ? "Lifetime"
      : u.duration === "7 days"
        ? "7 Days"
        : u.duration === "1 month"
          ? "1 Month"
          : u.duration === "6 months"
            ? "6 Months"
            : u.duration;

  const allUsers = users.data?.users ?? [];
  const pending = allUsers.filter((u) => u.status === "pending");
  // Pending doctors appear ONLY in Pending Requests above — listing
  // them again under All Doctors showed the same person twice.
  const doctors = allUsers.filter((u) => u.role === "doctor" && u.status !== "pending");
  const others = allUsers.filter((u) => u.role === "patient");

  const logLabel = (l: { event: string; success: boolean; detail: string }): string => {
    switch (l.event) {
      case "login": return "Login success";
      case "otp_verified": return "OTP verified";
      case "login_pin": return l.detail || "Wrong PIN";
      case "login_code": return l.detail || "Wrong OTP";
      case "account_locked": return "Account locked (3 tries)";
      case "signup_complete": return "Sign up request received";
      case "signup_code": return l.success ? "Sign up code sent" : "Sign up refused";
      case "signup_verify": return "Sign up - wrong OTP";
      case "delete_patient_otp": return "Delete OTP - wrong, not deleted";
      case "forgot_pin_code": return l.success ? "Forgot PIN - OTP sent" : "Forgot PIN refused";
      case "forgot_pin_verify": return l.detail || "Forgot PIN - wrong OTP";
      case "forgot_pin_reset": return "PIN reset - success";
      case "change_pin": return l.success ? "PIN changed" : (l.detail || "PIN change refused");
      case "change_pin_code": return "Change PIN - code sent";
      case "unlock": return l.success ? "Screen unlocked" : "Lock screen - wrong PIN";
      case "logout": return "Logged out";
      case "delete_patient": return "Patient deleted (OTP confirmed)";
      case "admin_approve": return l.detail || "Account approved";
      case "admin_reject": return l.detail || "Sign-up rejected";
      case "admin_block": return l.detail || "Account blocked";
      case "admin_unblock": return l.detail || "Account unblocked";
      case "admin_set_duration": return l.detail || "Duration changed";
      case "auto_backup_run": return l.detail || "Automatic backup check ran";
      default: return l.event.replace(/_/g, " ");
    }
  };
  const logMatchesFilter = (l: { event: string }): boolean => {
    switch (logFilter) {
      case "all": return true;
      case "login": return l.event === "login";
      // Every code event lives under OTP: verifications AND the code
      // sends for sign up, forgot PIN and change PIN.
      case "otp":
        return (
          l.event === "otp_verified" ||
          l.event === "signup_code" ||
          l.event === "forgot_pin_code" ||
          l.event === "change_pin_code"
        );
      case "wrong_pin": return l.event === "login_pin" || l.event === "login_code" || l.event === "forgot_pin_verify";
      case "locked": return l.event === "account_locked";
      case "signup": return l.event.startsWith("signup");
      case "delete": return l.event === "delete_patient_otp" || l.event === "delete_patient";
      case "forgot": return l.event.startsWith("forgot_pin");
      case "admin": return l.event.startsWith("admin_");
      default: return true;
    }
  };
  const q = logSearch.trim().toLowerCase();
  const shownLogs = (logs.data?.logs ?? []).filter(
    (l) =>
      logMatchesFilter(l) &&
      (q === "" ||
        l.phone.toLowerCase().includes(q) ||
        l.userName.toLowerCase().includes(q) ||
        l.event.toLowerCase().includes(q) ||
        l.detail.toLowerCase().includes(q) ||
        logLabel(l).toLowerCase().includes(q)),
  );
  const lastAutoRun = (logs.data?.logs ?? []).find((l) => l.event === "auto_backup_run");

  const doctorCard = (u: (typeof allUsers)[number], showActions: boolean) => (
    <article key={u.id}
      className="rehab-card min-w-0 rounded-[var(--radius)] bg-[var(--surface)] p-3">
      <div className="flex items-center gap-3">
        <Avatar url={u.photoUrl} name={u.name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{u.name}</p>
          <p className="truncate text-sm text-[var(--dim)]">{u.phone}</p>
          {u.email && (
            <p className="truncate text-sm text-[var(--dim)]">{u.email}</p>
          )}
        </div>
        <span className="shrink-0 rounded-full px-2 py-1 text-xs font-semibold capitalize"
          style={statusStyle(u.status)}>
          {u.status}
        </span>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        Duration: {durationLabel(u)}
        {u.expiresAt ? ` (until ${fmtDateOnly(u.expiresAt)})` : ""}
        {" · "}Joined {fmtDateOnly(u.createdAt)}
      </p>
      {showActions && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {u.status === "pending" && (
            <>
              <button type="button" className={primaryBtn}
                onClick={() => setPendingAction({ userId: u.id, name: u.name, kind: "status", action: "approve", label: `Approve ${u.name}? The account becomes active and its duration clock starts now.` })}>
                <Check size={16} /> Approve
              </button>
              <button type="button" className={ghostBtn}
                onClick={() => setPendingAction({ userId: u.id, name: u.name, kind: "status", action: "reject", label: `Reject ${u.name}'s sign-up? They will not be able to log in.` })}>
                <X size={16} /> Reject
              </button>
            </>
          )}
          {u.status === "active" && (
            <button type="button" className={ghostBtn}
              onClick={() => setPendingAction({ userId: u.id, name: u.name, kind: "status", action: "block", label: `Block ${u.name}? They are logged out and cannot log in until unblocked.` })}>
              <Ban size={16} /> Block
            </button>
          )}
          {u.status === "blocked" && (
            <button type="button" className={primaryBtn}
              onClick={() => setPendingAction({ userId: u.id, name: u.name, kind: "status", action: "unblock", label: `Unblock ${u.name}? The account becomes active again.` })}>
              <Check size={16} /> Unblock
            </button>
          )}
          {u.status === "rejected" && (
            <button type="button" className={primaryBtn}
              onClick={() => setPendingAction({ userId: u.id, name: u.name, kind: "status", action: "unblock", label: `Approve ${u.name} again? The rejected sign-up becomes an active account.` })}>
              <Check size={16} /> Approve again
            </button>
          )}
          <select aria-label={`Account duration for ${u.name}`}
            className="rehab-card max-w-full rounded-full bg-[var(--surface)] px-3 py-2 text-sm"
            value={durationKeyOf(u)}
            onChange={(e) => {
              const key = e.target.value as "lifetime" | "7days" | "1month" | "6months";
              const label = key === "lifetime" ? "Lifetime" : key === "7days" ? "7 Days" : key === "1month" ? "1 Month" : "6 Months";
              setPendingAction({
                userId: u.id, name: u.name, kind: "duration", durationKey: key,
                label: `Set ${u.name}'s duration to ${label}?${u.status === "pending" ? " The clock starts when the account is approved." : ""}`,
              });
            }}>
            <option value="lifetime">Lifetime</option>
            <option value="7days">7 Days</option>
            <option value="1month">1 Month</option>
            <option value="6months">6 Months</option>
          </select>
          {u.role === "doctor" && (
            <button type="button" className={ghostBtn}
              aria-expanded={detailDoctorId === u.id}
              onClick={() => {
                setDetailDoctorId(detailDoctorId === u.id ? null : u.id);
                setShowRecords(false);
              }}>
              <FileText size={16} /> {detailDoctorId === u.id ? "Hide details" : "View details"}
            </button>
          )}
        </div>
      )}
    </article>
  );

  const detailDoctor = allUsers.find((u) => u.id === detailDoctorId && u.role === "doctor") ?? null;
  const detailPatients = detailDoctor
    ? (patientsQ.data?.patients ?? []).filter((p) => p.doctorId === detailDoctor.id)
    : [];

  return (
    <section className="space-y-4 border-t-2 border-[var(--border)] pt-5">
      <h3 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight">
        <span className="rehab-gradient flex h-9 w-9 items-center justify-center rounded-[14px] text-white shadow-md">
          <ShieldCheck size={19} />
        </span>
        {t(lang, "adminPanel")}
      </h3>
      <ErrorNote message={error} />
      <OkNote message={okNote} />

      {pendingAction && (
        <div className="dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
          role="dialog" aria-modal="true" aria-label="Confirm admin action">
          <div className="rehab-card dialog-panel w-full max-w-sm rounded-[var(--radius)] bg-[var(--surface)] p-5">
            <h3 className="text-lg font-extrabold tracking-tight">Are you sure?</h3>
            <p className="mt-1.5 text-base">{pendingAction.label}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={primaryBtn}
                disabled={setStatus.isPending || setDuration.isPending}
                onClick={() => {
                  const p = pendingAction;
                  setPendingAction(null);
                  if (p.kind === "status") {
                    setStatus.mutate({ userId: p.userId, action: p.action });
                  } else {
                    setDuration.mutate({ userId: p.userId, durationKey: p.durationKey });
                  }
                }}>
                {(setStatus.isPending || setDuration.isPending) ? "…" : "Yes, confirm"}
              </button>
              <button type="button" className={ghostBtn} onClick={() => setPendingAction(null)}>
                {t(lang, "cancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div>
        <h4 className="flex items-center gap-2 text-lg font-bold">
          <CloudUpload size={19} style={{ color: "var(--accent)" }} /> Backup Status
        </h4>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Last automatic backup check:{" "}
          {lastAutoRun ? fmtDateTime(lastAutoRun.createdAt) : "No run recorded yet"}
        </p>
        <ul className="mt-2 space-y-1.5">
          {allUsers.filter((u) => u.role === "doctor").map((u) => (
            <li key={u.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="font-medium">{doctorDisplayName(u.name)}</span>
              <span className="text-[var(--dim)]">
                {u.lastBackupAt ? `Last backup ${fmtDateTime(u.lastBackupAt)}` : "No backup yet"}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h4 className="text-lg font-bold">Pending Requests</h4>
        {users.data && pending.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">No pending requests.</p>
        )}
        <div className="mt-2 grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {pending.map((u) => doctorCard(u, true))}
        </div>
      </div>

      <div>
        <h4 className="text-lg font-bold">All Doctors - Access</h4>
        {users.data && doctors.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">No doctor accounts yet.</p>
        )}
        <div className="mt-2 grid grid-cols-1 items-start gap-3 md:grid-cols-2">
          {doctors.map((u) => doctorCard(u, true))}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          Durations: Lifetime / 6 Months / 1 Month / 7 Days
        </p>
      </div>

      {others.length > 0 && (
        <div>
          <h4 className="text-lg font-bold">Patient Accounts</h4>
          <div className="mt-2 grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            {others.map((u) => doctorCard(u, true))}
          </div>
        </div>
      )}

      {detailDoctor && (
        <div className="expand-in space-y-4 rounded-[var(--radius)] border-2 border-[var(--accent)] bg-[var(--surface)] p-4 sm:p-5">
          <div className="flex items-start gap-3.5">
            <Avatar url={detailDoctor.photoUrl} name={detailDoctor.name} size={64} />
            <div className="min-w-0 flex-1">
              <p className="text-xl font-extrabold tracking-tight">{doctorDisplayName(detailDoctor.name)}</p>
              <p className="truncate text-sm text-[var(--dim)]">{detailDoctor.phone}</p>
              {detailDoctor.email && (
                <p className="truncate text-sm text-[var(--dim)]">{detailDoctor.email}</p>
              )}
            </div>
            <span className="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold capitalize"
              style={statusStyle(detailDoctor.status)}>
              {detailDoctor.status}
            </span>
            <button type="button" aria-label="Close doctor details"
              className="flex h-9 w-9 shrink-0 items-center justify-center text-[var(--dim)]"
              onClick={() => { setDetailDoctorId(null); setShowRecords(false); }}>
              <X size={20} />
            </button>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-base sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Qualification</dt>
              <dd className="mt-0.5">{detailDoctor.qualification || "Not added yet"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Clinic</dt>
              <dd className="mt-0.5">{detailDoctor.clinic || "Not added yet"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Timings</dt>
              <dd className="mt-0.5">{detailDoctor.timings || "Not added yet"}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Duration</dt>
              <dd className="mt-0.5">
                {durationLabel(detailDoctor)}
                {detailDoctor.expiresAt ? ` (until ${fmtDateOnly(detailDoctor.expiresAt)})` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Joined</dt>
              <dd className="mt-0.5">{fmtDateOnly(detailDoctor.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Patients</dt>
              <dd className="mt-0.5">{detailDoctor.patientCount}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Last login</dt>
              <dd className="mt-0.5">
                {detailDoctor.lastLoginAt ? fmtDateTime(detailDoctor.lastLoginAt) : "Never logged in"}
                {` · ${detailDoctor.loginCount} login${detailDoctor.loginCount === 1 ? "" : "s"} in total`}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Last backup</dt>
              <dd className="mt-0.5">
                {detailDoctor.lastBackupAt ? fmtDateTime(detailDoctor.lastBackupAt) : "No backup yet"}
              </dd>
            </div>
          </dl>
          {detailDoctor.bio && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Bio</p>
              <p className="mt-0.5 whitespace-pre-wrap text-base">{detailDoctor.bio}</p>
            </div>
          )}
          <div>
            <h5 className="text-base font-bold">
              Patients of {doctorDisplayName(detailDoctor.name)} ({detailPatients.length})
            </h5>
            {detailPatients.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--dim)]">No patients yet.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {detailPatients.map((p) => (
                  <li key={p.id}
                    className="flex min-w-0 items-center gap-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-2.5">
                    <Avatar url={p.photoUrl} name={p.name} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold">{p.name}</span>
                      <span className="block truncate text-xs text-[var(--dim)]">
                        {p.phone || "No phone"}
                        {p.condition ? ` · ${p.condition}` : ""}
                        {p.diagnosis ? ` · ${p.diagnosis}` : ""}
                      </span>
                      <span className="block text-xs text-[var(--dim)]">
                        Added {fmtDateOnly(p.createdAt)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-4 border-t border-[var(--border)] pt-4">
            <button type="button" className={primaryBtn} aria-expanded={showRecords}
              onClick={() => setShowRecords((v) => !v)}>
              <FileText size={18} /> {showRecords ? "Hide patient records" : "View Records of Patient"}
            </button>
            {showRecords && (
              <AdminDoctorRecords token={token} doctorId={detailDoctor.id} lang={lang} />
            )}
          </div>
        </div>
      )}

      <div>
        <h4 className="flex items-center gap-2 text-lg font-bold">
          <Activity size={19} style={{ color: "var(--accent)" }} /> Login Activity
        </h4>
        <p className="text-xs text-[var(--dim)]">Admin only - security log</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <div className="relative min-w-44 flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
            <input aria-label="Search login activity by name or phone"
              placeholder="Search name or phone..."
              className={`${inputCls} pl-10`} value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)} />
          </div>
          <select aria-label="Filter login activity" className={`${inputCls} w-auto max-w-full`}
            value={logFilter} onChange={(e) => setLogFilter(e.target.value)}>
            <option value="all">All</option>
            <option value="login">Login success</option>
            <option value="otp">OTP verified</option>
            <option value="wrong_pin">Wrong PIN / OTP</option>
            <option value="locked">Account locked</option>
            <option value="signup">Sign up requests</option>
            <option value="delete">Delete OTP</option>
            <option value="forgot">Forgot PIN</option>
            <option value="admin">Admin actions</option>
          </select>
        </div>
        {logs.data && shownLogs.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">No activity recorded yet.</p>
        )}
        <div className="mt-2 max-h-80 overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] px-3 py-1">
        <ul className="space-y-1">
          {shownLogs.map((l) => (
            <li key={l.id}
              className="flex flex-wrap items-baseline gap-x-2 border-b border-[var(--border)] py-1.5 text-sm">
              <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold"
                style={l.success
                  ? { background: "var(--ok-soft)", color: "var(--ok)" }
                  : { background: "var(--danger-soft)", color: "var(--danger)" }}>
                {l.success ? "OK" : "Failed"}
              </span>
              <span className="min-w-0 font-medium">{logLabel(l)}</span>
              <span className="min-w-0 [overflow-wrap:anywhere] text-[var(--dim)]">
                {l.userName ? `${l.userName} · ` : ""}{l.phone}
              </span>
              <span className="ml-auto shrink-0 text-xs text-[var(--dim)]">{fmtDateTime(l.createdAt)}</span>
            </li>
          ))}
        </ul>
        </div>
      </div>
    </section>
  );
}

function SettingsTab({
  token, user, lang, setLang, mode, onToggleMode, onUserChange, onLock, onLogout,
}: {
  token: string; user: User; lang: string;
  setLang: (l: string) => void; mode: "light" | "dark"; onToggleMode: () => void;
  onUserChange: () => void; onLock: () => void; onLogout: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pinCode, setPinCode] = useState<string | null>(null);
  const [pinEmailed, setPinEmailed] = useState(false);
  const [pinEmailNote, setPinEmailNote] = useState("");
  const [pinCodeInput, setPinCodeInput] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [showQueries, setShowQueries] = useState(false);
  const saveSettings = useMutation({
    mutationFn: async (v: { language?: string; backupFrequency?: "daily" | "weekly" | "monthly" }) =>
      await api.updateSettings({ token, ...v }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      onUserChange();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Save failed."),
  });
  const reqPinCode = useMutation({
    mutationFn: async () => await api.requestChangePinCode({ token }),
    onSuccess: (r) => {
      setPinCode(r.testCode); setPinEmailed(r.emailed); setPinEmailNote(r.emailNote);
      setPinCodeInput(""); setError(null);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not send the code."),
  });
  const changePin = useMutation({
    mutationFn: async () =>
      await api.changePin({ token, code: pinCodeInput.trim(), newPin }),
    onSuccess: onLogout,
    onError: (e) => setError(e instanceof Error ? e.message : "PIN change failed."),
  });
  return (
    <div className="space-y-5">
      <h2 className="text-2xl font-extrabold tracking-tight">{t(lang, "settings")}</h2>
      <section className="space-y-4 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <div>
          <span className={labelCls}>
            <Languages size={16} className="mr-1 inline" /> {t(lang, "language")}
          </span>
          <button type="button" className={`${inputCls} flex items-center justify-between`}
            aria-label={`${t(lang, "language")}: ${LANGUAGES.find((l) => l.code === lang)?.label ?? "English"}`}
            aria-haspopup="dialog"
            onClick={() => setShowLangPicker(true)}>
            <span>{LANGUAGES.find((l) => l.code === lang)?.label ?? "English"}</span>
            <ChevronDown size={18} className="text-[var(--dim)]" />
          </button>
        </div>
        <div>
          <span className={labelCls}>
            <Moon size={16} className="mr-1 inline" /> {t(lang, "appearance")}
          </span>
          <button type="button" role="switch" aria-checked={mode === "dark"}
            aria-label={t(lang, "darkTheme")}
            className={`${inputCls} flex items-center justify-between`}
            onClick={onToggleMode}>
            <span className="flex items-center gap-2">
              {mode === "dark"
                ? <Moon size={18} style={{ color: "var(--accent)" }} />
                : <Sun size={18} style={{ color: "var(--accent)" }} />}
              {mode === "dark" ? t(lang, "darkTheme") : t(lang, "lightTheme")}
            </span>
            <span aria-hidden="true" className="relative h-7 w-12 shrink-0 rounded-full"
              style={{ background: mode === "dark" ? "var(--accent)" : "var(--border)" }}>
              <span className="absolute top-0.5 h-6 w-6 rounded-full bg-white shadow"
                style={{ left: mode === "dark" ? "1.375rem" : "0.125rem" }} />
            </span>
          </button>
        </div>
      </section>
      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
        <BackupPanel token={token} user={user} lang={lang} onUserChange={onUserChange} />
      <section className="space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <h3 className="flex items-center gap-2.5 text-lg font-bold">
          <span className="rehab-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-md">
            <Lock size={16} />
          </span>
          {t(lang, "changePin")}
        </h3>
        {pinCode === null ? (
          <button type="button" className={ghostBtn} disabled={reqPinCode.isPending}
            onClick={() => reqPinCode.mutate()}>
            {reqPinCode.isPending ? "…" : "Send code to change PIN"}
          </button>
        ) : (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (pinCodeInput.trim().length !== 6) { setError("Enter the 6-digit code."); return; }
            if (newPin.length < 4) { setError("Choose a PIN of at least 4 digits."); return; }
            if (newPin !== confirmPin) { setError("The two PINs do not match."); return; }
            changePin.mutate();
          }}>
            <h4 className="text-base font-bold">{t(lang, "enterOtp")}</h4>
            <OtpCodeArea code={pinCode} emailed={pinEmailed} lang={lang} emailNote={pinEmailNote} />
            <OtpBoxesInput id="cp-code" value={pinCodeInput} onChange={setPinCodeInput} lang={lang} />
            <OtpStepActions lang={lang}
              onResend={() => reqPinCode.mutate()}
              resendPending={reqPinCode.isPending}
              onEdit={() => {
                setPinCode(null); setPinCodeInput(""); setNewPin(""); setConfirmPin("");
                setError(null);
              }} />
            <div>
              <label className={labelCls} htmlFor="cp-pin">{t(lang, "newPin")}</label>
              <input id="cp-pin" {...FIELDS.changePin.newPin} className={inputCls} type="password" inputMode="numeric"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))} />
            </div>
            <div>
              <label className={labelCls} htmlFor="cp-pin2">{t(lang, "confirmPin")}</label>
              <input id="cp-pin2" className={inputCls} type="password" inputMode="numeric"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))} />
            </div>
            <p className="text-xs text-[var(--dim)]">
              Changing the PIN ends this login — you will log in again with the new PIN.
            </p>
            <button type="submit" className={primaryBtn} disabled={changePin.isPending}>
              {changePin.isPending ? "…" : t(lang, "changePin")}
            </button>
          </form>
        )}
      </section>
      </div>

      <section className="space-y-3 rehab-card rounded-[var(--radius)] bg-[var(--surface)] p-4">
        <h3 className="flex items-center gap-2.5 text-lg font-bold">
          <span className="rehab-gradient flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-md">
            <MessageCircle size={16} />
          </span>
          {t(lang, "queries")}
        </h3>
        <p className="text-sm text-[var(--dim)]">
          Questions about the app? Message us on WhatsApp or email.
        </p>
        <button type="button" className={ghostBtn} onClick={() => setShowQueries(true)}>
          <MessageCircle size={18} /> {t(lang, "queries")}
        </button>
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="button" className={ghostBtn} onClick={onLock}>
          <Lock size={18} /> {t(lang, "lock")}
        </button>
        <button type="button" className={dangerBtn} style={{ background: "var(--danger)" }}
          onClick={onLogout}>
          <LogOut size={18} /> {t(lang, "logout")}
        </button>
      </div>
      <ErrorNote message={error} />

      {showLangPicker && (
        <LanguagePickerDialog lang={lang}
          onPick={(code) => { setLang(code); saveSettings.mutate({ language: code }); }}
          onClose={() => setShowLangPicker(false)} />
      )}
      {showQueries && <QueriesDialog lang={lang} onClose={() => setShowQueries(false)} />}

      {user.role === "admin" && <AdminPanel token={token} lang={lang} />}
    </div>
  );
}

function AdminHome({
  token, lang, onOpenPanel,
}: {
  token: string; lang: string; onOpenPanel: () => void;
}) {
  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api.adminListUsers({ token }),
  });
  const patientsList = useQuery({
    queryKey: ["admin-patients"],
    queryFn: () => api.adminListPatients({ token }),
  });
  const list = users.data?.users ?? [];
  const pending = list.filter((u) => u.status === "pending");
  const doctorCount = list.filter((u) => u.role === "doctor").length;
  const patientAccounts = list.filter((u) => u.role === "patient").length;
  const activeCount = list.filter((u) => u.status === "active").length;
  const blockedCount = list.filter((u) => u.status === "blocked").length;
  const patientRecords = patientsList.data?.patients.length ?? 0;
  return (
    <div className="space-y-5">
      <div className="rehab-gradient relative overflow-hidden rounded-[var(--radius)] p-5 text-white"
        style={{ boxShadow: "var(--shadow-lift)" }}>
        <span aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10" />
        <span aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 right-16 h-32 w-32 rounded-full bg-white/10" />
        <span aria-hidden="true" className="hero-sheen" />
        <div className="relative">
          <h2 className="text-2xl font-extrabold tracking-tight">Admin overview</h2>
          <p className="mt-1 text-sm text-white/80">
            Approve new doctors and control access from the Admin Panel.
          </p>
        </div>
      </div>
      <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--accent-strong)" }}>{doctorCount}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Doctors</p>
        </div>
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--accent-strong)" }}>{patientRecords}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Patient records</p>
        </div>
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--accent-strong)" }}>{patientAccounts}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Patient accounts</p>
        </div>
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--ok)" }}>{activeCount}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Active</p>
        </div>
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--danger)" }}>{blockedCount}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Blocked</p>
        </div>
        <div className="rehab-card rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3.5 text-center">
          <p className="text-3xl font-extrabold" style={{ color: "var(--warn)" }}>{pending.length}</p>
          <p className="text-xs font-semibold text-[var(--dim)]">Pending</p>
        </div>
      </div>
      {pending.length > 0 ? (
        <div className="flex items-center gap-3 rounded-[var(--radius)] p-4"
          style={{ background: "var(--warn-soft)", border: "1px solid var(--warn)" }}
          role="status">
          <ShieldCheck size={22} className="shrink-0" style={{ color: "var(--warn)" }} />
          <p className="text-sm">
            {pending.length} account{pending.length === 1 ? " is" : "s are"} waiting for approval —
            open the <strong>{t(lang, "adminPanel")}</strong> to review.
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-[var(--radius)] bg-[var(--surface-alt)] p-4">
          <BadgeCheck size={22} className="shrink-0" style={{ color: "var(--accent)" }} />
          <p className="text-sm text-[var(--dim)]">No accounts are waiting for approval.</p>
        </div>
      )}
      <button type="button" className={`${primaryBtn} w-full py-3.5`}
        onClick={onOpenPanel}>
        <ShieldCheck size={19} /> Open {t(lang, "adminPanel")}
      </button>
    </div>
  );
}

function LockScreen({
  token, lang, onUnlock, onLogout,
}: {
  token: string; lang: string; onUnlock: () => void; onLogout: () => void;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const unlock = useMutation({
    mutationFn: async () => await api.unlockWithPin({ token, pin }),
    onSuccess: onUnlock,
    onError: (e) => setError(e instanceof Error ? e.message : "That PIN is not correct."),
  });
  return (
    <div className="mx-auto max-w-sm space-y-4 py-10 text-center">
      <div className="flex justify-center"><Logo size={64} /></div>
      <h2 className="text-2xl font-extrabold tracking-tight">Rehab Easy is locked</h2>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        if (!pin) { setError("Enter your PIN."); return; }
        unlock.mutate();
      }}>
        <div className="text-left">
          <label className={labelCls} htmlFor="unlock-pin">{t(lang, "pin")}</label>
          <input id="unlock-pin" {...FIELDS.unlockWithPin.pin} type="password" inputMode="numeric"
            className={`${inputCls} text-center`} value={pin}
            onChange={(e) => setPin(e.target.value)} autoFocus />
        </div>
        <ErrorNote message={error} />
        <button type="submit" className={`${primaryBtn} w-full`} disabled={unlock.isPending}>
          {unlock.isPending ? "…" : "Unlock"}
        </button>
      </form>
      <button type="button" className={ghostBtn} onClick={onLogout}>
        <LogOut size={18} /> {t(lang, "logout")}
      </button>
    </div>
  );
}

// Mobile-app frame: one centred app column on a deep-navy backdrop.
// "narrow" (auth / locked) keeps a phone-width column at every size;
// "wide" (the signed-in app) opens up only enough for the tablet/desktop
// grids the screens call for — Patients 2–3 columns, Patient Detail and
// Settings / Admin 2 columns — and never wider.
// "shell" (the signed-in app) locks the frame to exactly the viewport
// height like a native app: the frame itself never scrolls or
// rubber-bands; only the content region inside it scrolls, so the top
// of the screen and the bottom nav stay pinned in place.
function AppFrame({
  mode, rtl, width, shell, children,
}: {
  mode: "light" | "dark"; rtl: boolean; width: "narrow" | "wide"; shell?: boolean; children: ReactNode;
}) {
  return (
    <div className={`app-backdrop ${shell ? "app-shell" : "min-h-screen"}`} data-mode={mode}
      dir={rtl ? "rtl" : "ltr"}>
      <div
        className={`app-column mx-auto w-full text-[var(--text)] ${
          width === "narrow" ? "max-w-md lg:max-w-lg" : "max-w-6xl"
        } ${shell ? "flex h-full min-h-0 flex-col" : "min-h-screen"}`}
      >
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// App shell
// ---------------------------------------------------------------------------

// The server's session-ending refusals: the exact message prefixes
// requireUser throws in server/src/actions.ts when a session is truly
// over (signed out elsewhere, expired, account gone, blocked, still
// pending, not approved, or the account's duration has ended). Only
// these end the login saved on this device. Any other profile-load
// failure — a network drop ("The app could not confirm the result…"),
// a busy or restarting server, the app being republished — is
// temporary: the login stays saved and the user just retries.
const SESSION_ENDED_PREFIXES = [
  "You are not logged in.",
  "Your session has expired.",
  "This account no longer exists.",
  "Your account has been blocked.",
  "Your account is still Pending",
  "Your sign-up was not approved.",
  "Your account duration has ended.",
];

function isSessionEndedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return SESSION_ENDED_PREFIXES.some((prefix) => message.startsWith(prefix));
}

// Shown when a saved login exists but the profile could not be loaded
// for a temporary reason. The session is still alive — this screen
// never asks for the phone number, PIN or a code; it only retries, and
// offers Log out for anyone who really wants to switch accounts.
function SessionReconnect({
  busy, onRetry, onLogout,
}: {
  busy: boolean; onRetry: () => void; onLogout: () => void;
}) {
  return (
    <div className="mx-auto max-w-sm space-y-4 py-10 text-center">
      <div className="flex justify-center"><Logo size={64} /></div>
      <h2 className="text-2xl font-extrabold tracking-tight">Can&apos;t connect right now</h2>
      <p className="text-base text-[var(--dim)]">
        You are still logged in — your session is saved on this device.
        Check your internet connection and try again. You won&apos;t need
        your PIN or a new code.
      </p>
      <button type="button" className={`${primaryBtn} w-full`} disabled={busy} onClick={onRetry}>
        {busy ? "…" : "Try again"}
      </button>
      <button type="button" className={ghostBtn} onClick={onLogout}>
        <LogOut size={18} /> Log out
      </button>
    </div>
  );
}

type TabId = "home" | "patients" | "profile" | "settings";
type AuthScreen = "welcome" | "login" | "forgot" | "signup-doctor" | "signup-patient" | "setup-admin";

export function App() {
  const queryClient = useQueryClient();
  const [splash, setSplash] = useState(true);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [authScreen, setAuthScreen] = useState<AuthScreen>("welcome");
  const [tab, setTab] = useState<TabId>("home");
  const [openPatientId, setOpenPatientId] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  // Session timing: true when the app was opened after the session's
  // 1-hour PIN-free window had passed. Decided once per app open (the
  // first profile load for this token) — never re-checked while the app
  // stays open, so nothing interrupts a session in use.
  const [expiredLock, setExpiredLock] = useState(false);
  const checkedTokenRef = useRef<string | null>(null);
  const [showSignupChoice, setShowSignupChoice] = useState(false);
  const [addSignal, setAddSignal] = useState(0);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [showQueries, setShowQueries] = useState(false);
  const [localLang, setLocalLang] = useState(() => localStorage.getItem(LANG_KEY) ?? "en");
  // Light is the default appearance (owner's rule): a phone set to dark
  // mode still opens the app light. Dark appears only when the user has
  // explicitly chosen it — the saved device choice here, or the mode
  // saved on their account, which is adopted once they are signed in.
  const [mode, setMode] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === "dark" ? "dark" : "light";
  });

  useEffect(() => {
    const id = window.setTimeout(() => setSplash(false), 1600);
    return () => window.clearTimeout(id);
  }, []);

  const bootstrap = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => api.getBootstrap({}),
    enabled: !token,
  });
  const me = useQuery({
    queryKey: ["me", token],
    queryFn: () => api.me({ token: token ?? "" }),
    enabled: !!token,
  });

  // A failed profile load must NOT by itself log the user out. The
  // profile is re-fetched in the background during ordinary use (after
  // saves, and when the app data changes elsewhere), and one temporary
  // failure — a network drop, a busy server, the app being republished —
  // used to delete the saved login and throw the user back to the
  // Welcome screen even though their session was still valid on the
  // server (the "pressing Home logs me out" bug). Only the server's own
  // session-ending refusals (the exact messages requireUser throws in
  // server/src/actions.ts) end the login on this device; every other
  // failure keeps the token, and the reconnect screen below offers a
  // retry instead of a forced sign-in.
  useEffect(() => {
    if (token && me.error && isSessionEndedError(me.error)) {
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
    }
  }, [token, me.error]);

  // The 1-hour check runs exactly once per app open: on the first
  // profile load for this token. If the window has passed, the PIN-only
  // screen opens — no phone number, no new code. A correct PIN starts a
  // fresh hour (the server re-stamps the session on unlock).
  useEffect(() => {
    if (!token || !me.data) return;
    if (checkedTokenRef.current === token) return;
    checkedTokenRef.current = token;
    if (me.data.pinRequired) setExpiredLock(true);
  }, [token, me.data]);

  const user = me.data?.user ?? null;
  const lang = user?.language ?? localLang;
  // There is no colour theme: one fixed brand look, and Light / Dark is
  // the only appearance choice. The choice is stored on the account
  // (user.mode), so it follows the user to any device they sign in on;
  // this device's saved copy only covers the signed-out screens.
  const rtl = isRtl(lang);

  // Adopt the account's saved mode whenever it loads or changes.
  const accountMode = user?.mode;
  useEffect(() => {
    if (accountMode === "light" || accountMode === "dark") {
      setMode(accountMode);
      localStorage.setItem(MODE_KEY, accountMode);
    }
  }, [accountMode]);

  const setLang = (l: string) => {
    setLocalLang(l);
    localStorage.setItem(LANG_KEY, l);
  };
  const toggleMode = () => {
    const next = mode === "dark" ? "light" : "dark";
    setMode(next);
    localStorage.setItem(MODE_KEY, next);
    if (token) {
      // Save it on the account too, so the choice follows the user.
      void api.updateSettings({ token, mode: next })
        .then(() => queryClient.invalidateQueries({ queryKey: ["me"] }))
        .catch(() => undefined);
    }
  };

  const doLogout = () => {
    if (token) {
      void api.logout({ token }).catch(() => undefined);
    }
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setLocked(false);
    setExpiredLock(false);
    setOpenPatientId(null);
    setTab("home");
    setAuthScreen("welcome");
    queryClient.clear();
  };

  if (splash) {
    return (
      <div className="app-backdrop min-h-screen" data-mode={mode}>
        <div className="app-column splash-screen mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center gap-4">
          <span className="splash-logo inline-block">
            <Logo size={96} />
          </span>
          <p className="rehab-gradient-text font-display text-3xl font-extrabold"
            style={{ fontFamily: "var(--font-display)" }}>
            Rehab Easy
          </p>
          <p className="text-sm text-[var(--dim)]">{t(localLang, "welcomeSub")}</p>
        </div>
      </div>
    );
  }

  // Logged-out: welcome / login / signup
  if (!token || !user) {
    return (
      <AppFrame mode={mode} rtl={rtl} width="narrow">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main key={authScreen} className="w-full px-5 pb-10 pt-6">
          {token && me.error && !isSessionEndedError(me.error) ? (
            <SessionReconnect
              busy={me.isFetching}
              onRetry={() => { void me.refetch(); }}
              onLogout={doLogout} />
          ) : token && me.isPending ? (
            <div className="pt-10">
              <ListSkeleton rows={3} />
            </div>
          ) : authScreen === "welcome" ? (
            <div className="flex min-h-[80vh] flex-col">
              <div className="rise-in flex flex-col items-center gap-2 pt-10 text-center">
                <span className="relative inline-block">
                  <span aria-hidden="true"
                    className="absolute inset-0 scale-[1.9] rounded-full opacity-60 blur-2xl"
                    style={{ background: "var(--gradient-soft)" }} />
                  <span className="relative block" style={{ filter: "drop-shadow(0 16px 30px rgba(29, 78, 216, 0.35))" }}>
                    <Logo size={104} />
                  </span>
                </span>
                <p className="mt-4 text-4xl font-black tracking-tight text-[var(--text)]">
                  {t(lang, "appName")}
                </p>
                <p className="text-sm font-semibold tracking-wide text-[var(--dim)]">{t(lang, "welcomeSub")}</p>
                <h1 className="rehab-gradient-text pt-7 text-4xl font-black">{t(lang, "welcome")}</h1>
              </div>
              <div className="rise-in mt-10 space-y-3.5">
                <button type="button"
                  className="rehab-gradient btn-gradient flex min-h-14 w-full items-center justify-center gap-2 rounded-3xl px-5 py-4 text-lg font-bold text-white hover:brightness-110"
                  onClick={() => setAuthScreen("login")}>
                  {t(lang, "login")}
                </button>
                <button type="button"
                  className="rehab-card flex min-h-14 w-full items-center justify-center gap-2 rounded-3xl bg-[var(--surface)] px-5 py-4 text-lg font-semibold text-[var(--text)]"
                  onClick={() => setShowSignupChoice(true)}>
                  {t(lang, "signup")}
                </button>
                <button type="button"
                  className="rehab-card flex min-h-14 w-full items-center justify-center gap-2 rounded-3xl bg-[var(--surface)] px-5 py-4 text-lg font-semibold text-[var(--text)]"
                  onClick={() => setShowLangPicker(true)}>
                  <Languages size={20} style={{ color: "var(--accent)" }} /> {t(lang, "chooseLanguage")}
                </button>
                <button type="button"
                  className="rehab-card flex min-h-14 w-full items-center justify-center gap-2 rounded-3xl bg-[var(--surface)] px-5 py-4 text-lg font-semibold text-[var(--text)]"
                  onClick={() => setShowQueries(true)}>
                  <MessageCircleQuestion size={20} style={{ color: "var(--accent)" }} /> {t(lang, "queries")}
                </button>
              </div>
              <p className="mt-auto pt-10 text-center text-xs text-[var(--dim)]">
                {t(lang, "footer")}
              </p>

              {showSignupChoice && (
                <div className="dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
                  role="dialog" aria-modal="true" aria-label={t(lang, "signUpAs")}>
                  <div className="rehab-card dialog-panel w-full max-w-sm rounded-[var(--radius)] bg-[var(--surface)] p-5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xl font-extrabold tracking-tight">{t(lang, "signUpAs")}</h2>
                      <button type="button" aria-label={t(lang, "cancel")}
                        className="flex h-9 w-9 items-center justify-center text-[var(--dim)]"
                        onClick={() => setShowSignupChoice(false)}>
                        <X size={20} />
                      </button>
                    </div>
                    <div className="mt-4 space-y-3">
                      <button type="button"
                        className="rehab-card w-full rounded-[var(--radius)] bg-[var(--surface)] p-4 text-left"
                        onClick={() => { setShowSignupChoice(false); setAuthScreen("signup-doctor"); }}>
                        <span className="flex items-center gap-2 text-base font-bold">
                          <Stethoscope size={19} style={{ color: "var(--accent)" }} />
                          Physiotherapist / Doctor
                        </span>
                      </button>
                      <button type="button"
                        className="rehab-card w-full rounded-[var(--radius)] bg-[var(--surface)] p-4 text-left"
                        onClick={() => { setShowSignupChoice(false); setAuthScreen("signup-patient"); }}>
                        <span className="flex items-center gap-2 text-base font-bold">
                          <UserRound size={19} style={{ color: "var(--accent)" }} />
                          Patient
                        </span>
                      </button>
                      {bootstrap.data && !bootstrap.data.adminExists && (
                        <button type="button" className="w-full py-2 text-center text-sm font-medium text-[var(--dim)]"
                          onClick={() => { setShowSignupChoice(false); setAuthScreen("setup-admin"); }}>
                          Admin Account
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {showLangPicker && (
                <LanguagePickerDialog
                  lang={lang}
                  onPick={(code) => setLang(code)}
                  onClose={() => setShowLangPicker(false)}
                />
              )}

              {showQueries && (
                <QueriesDialog lang={lang} onClose={() => setShowQueries(false)} />
              )}
            </div>
          ) : authScreen === "login" ? (
            <LoginForm lang={lang}
              onDone={(tok) => { setToken(tok); setTab("home"); }}
              onBack={() => setAuthScreen("welcome")}
              onForgot={() => setAuthScreen("forgot")} />
          ) : authScreen === "forgot" ? (
            <ForgotPasswordForm lang={lang}
              onBack={() => setAuthScreen("login")}
              onDone={() => setAuthScreen("login")} />
          ) : (
            <SignupForm
              lang={lang}
              role={authScreen === "setup-admin" ? "admin" : authScreen === "signup-doctor" ? "doctor" : "patient"}
              onBack={() => setAuthScreen("welcome")}
              onFinished={() => setAuthScreen("login")}
              onToWelcome={() => setAuthScreen("welcome")}
            />
          )}
        </main>
      </AppFrame>
    );
  }

  // Locked screen (session stays alive): shown for a manual lock, and
  // when the app is reopened after the session's 1-hour window — in
  // both cases only the PIN is asked, never the phone number or a code.
  if (locked || expiredLock) {
    return (
      <AppFrame mode={mode} rtl={rtl} width="narrow">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main className="w-full px-5">
          <LockScreen token={token} lang={lang}
            onUnlock={() => {
              setLocked(false);
              setExpiredLock(false);
              queryClient.invalidateQueries({ queryKey: ["me"] });
            }}
            onLogout={doLogout} />
        </main>
      </AppFrame>
    );
  }

  const tabs: Array<{ id: TabId; label: string; icon: typeof Home }> = [
    { id: "home", label: t(lang, "home"), icon: Home },
    ...(user.role === "doctor" || user.role === "admin"
      ? [{ id: "patients" as TabId, label: t(lang, "patients"), icon: Users }]
      : []),
    { id: "profile", label: t(lang, "profile"), icon: CircleUserRound },
    { id: "settings", label: t(lang, "settings"), icon: SettingsIcon },
  ];

  return (
    <AppFrame mode={mode} rtl={rtl} width="wide" shell>
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="app-scroll-region min-h-0 w-full flex-1 overflow-y-auto px-4 pb-8 pt-4 sm:px-6 lg:px-10">
        <div key={openPatientId !== null ? `patient-${openPatientId}` : tab} className="screen-in">
        {openPatientId !== null && user.role === "doctor" ? (
          <PatientRecordPage token={token} patientId={openPatientId} lang={lang}
            onBack={() => setOpenPatientId(null)}
            onDeleted={() => {
              setOpenPatientId(null);
              queryClient.invalidateQueries({ queryKey: ["patients"] });
              queryClient.invalidateQueries({ queryKey: ["doctor-home"] });
            }} />
        ) : tab === "home" ? (
          user.role === "doctor" ? (
            <DoctorHome token={token} user={user} lang={lang}
              openPatient={(id) => setOpenPatientId(id)}
              onOpenSettings={() => setTab("settings")}
              onOpenPatients={() => setTab("patients")}
              onAddPatient={() => { setTab("patients"); setAddSignal((n) => n + 1); }} />
          ) : user.role === "patient" ? (
            <PatientHome token={token} lang={lang} />
          ) : (
            <AdminHome token={token} lang={lang} onOpenPanel={() => setTab("settings")} />
          )
        ) : tab === "patients" && user.role === "doctor" ? (
          <PatientsTab token={token} lang={lang} openPatient={(id) => setOpenPatientId(id)}
            addSignal={addSignal} />
        ) : tab === "patients" && user.role === "admin" ? (
          <AdminPatientsTab token={token} lang={lang} />
        ) : tab === "profile" ? (
          <ProfileTab token={token} user={user} lang={lang}
            onUserChange={() => queryClient.invalidateQueries({ queryKey: ["me"] })} />
        ) : (
          <SettingsTab token={token} user={user} lang={lang}
            setLang={setLang} mode={mode} onToggleMode={toggleMode}
            onUserChange={() => queryClient.invalidateQueries({ queryKey: ["me"] })}
            onLock={() => setLocked(true)} onLogout={doLogout} />
        )}
        </div>
      </main>
      <nav aria-label="Main"
        className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-1"
        style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <div className="glass-nav mx-auto flex max-w-xl gap-1 rounded-full p-1.5">
          {tabs.map((tb) => {
            const active = tab === tb.id && openPatientId === null;
            return (
              <button key={tb.id} type="button"
                aria-current={active ? "page" : undefined}
                className={`flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1.5 text-xs ${active ? "rehab-gradient btn-gradient font-bold text-white" : "font-medium hover:bg-[var(--surface-alt)]"}`}
                style={active ? undefined : { color: "var(--dim)" }}
                onClick={() => { setTab(tb.id); setOpenPatientId(null); }}>
                <tb.icon size={22} />
                <span className="max-w-full truncate">{tb.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </AppFrame>
  );
}
