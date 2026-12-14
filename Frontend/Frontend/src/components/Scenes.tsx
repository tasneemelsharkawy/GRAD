import { useId } from "react";
import type { ParameterDefinition, SceneConfig } from "../lib/api";

/** Illustrations for the scene cards (drawn, not screenshots of the VR scenes). */
export function SceneArt({ slug, className = "" }: { slug: string; className?: string }) {
  const id = useId().replace(/:/g, "");
  if (slug.startsWith("aquaphobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label="Illustration of a poolside">
        <defs>
          <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#5b46b8" /></linearGradient>
          <linearGradient id={`water${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fd3f2" /><stop offset="1" stopColor="#3a8fd0" /></linearGradient>
        </defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        <rect y="96" width="320" height="84" fill="#d9cdf6" />
        <path d="M44 112h232l22 52H22z" fill={`url(#water${id})`} stroke="#f4efff" strokeWidth="4" strokeLinejoin="round" />
        <path d="M58 128c14-5 26 5 40 0s26-5 40 0 26 5 40 0 26-5 40 0 26 5 34 0M50 146c16-5 28 5 44 0s28-5 44 0 28 5 44 0 28-5 44 0 28 5 38 0" fill="none" stroke="#e8f8ff" strokeWidth="2.5" strokeLinecap="round" opacity=".8" />
        <path d="M246 104v-26M262 104v-26M246 84h16M246 94h16" stroke="#f4efff" strokeWidth="3" strokeLinecap="round" />
        <circle cx="64" cy="40" r="14" fill="#f6e7b8" opacity=".9" />
      </svg>
    );
  }
  if (slug.startsWith("acrophobia")) {
    return (
      <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label="Illustration of a high building view">
        <defs><linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a2063" /><stop offset="1" stopColor="#7a5bd6" /></linearGradient></defs>
        <rect width="320" height="180" fill={`url(#sky${id})`} />
        {[[20, 120, 36], [62, 96, 30], [100, 132, 26], [196, 110, 34], [236, 86, 28], [270, 126, 40]].map(([x, y, w]) => (
          <g key={x}><rect x={x} y={y} width={w} height={180 - y} fill="#3b2f7c" />
            {Array.from({ length: Math.floor((180 - y) / 14) }, (_, i) => <rect key={i} x={x + 6} y={y + 6 + i * 14} width={w - 12} height="4" fill="#cbbcfa" opacity=".35" />)}
          </g>
        ))}
        <path d="M128 40h64v140h-64z" fill="#efe6ff" />
        <path d="M120 40h80" stroke="#f4efff" strokeWidth="6" strokeLinecap="round" />
        <path d="M124 26h72M124 26v14M148 26v14M172 26v14M196 26v14" stroke="#cbbcfa" strokeWidth="3" strokeLinecap="round" />
        {Array.from({ length: 9 }, (_, i) => <rect key={i} x="140" y={54 + i * 14} width="40" height="5" fill="#7a5bd6" opacity=".55" />)}
      </svg>
    );
  }
  return (
    <svg className={`th-scene-art ${className}`} viewBox="0 0 320 180" role="img" aria-label="Scene illustration">
      <rect width="320" height="180" fill="#2a2063" /><circle cx="160" cy="90" r="40" fill="#5b46b8" />
    </svg>
  );
}

export function formatValue(def: ParameterDefinition, value: unknown) {
  if (def.type === "boolean") return value ? "On" : "Off";
  if (def.type === "enum") return def.options.find((o) => o.value === value)?.label ?? String(value);
  return `${value}${def.unit ? ` ${def.unit}` : ""}`;
}

/** Controls for a scene's parameters, generated from the definitions the backend provides. */
export function SceneConfigEditor({ parameters, value, onChange, disabled }: { parameters: ParameterDefinition[]; value: SceneConfig; onChange: (next: SceneConfig) => void; disabled?: boolean }) {
  const set = (key: string, v: number | boolean | string) => onChange({ ...value, [key]: v });
  return (
    <div className="th-config">
      {parameters.map((p) => {
        const current = value[p.key] ?? p.default;
        const descId = `desc-${p.key}`;
        return (
          <div key={p.key} className="th-config-row">
            <div className="th-config-label">
              <span id={`label-${p.key}`}>{p.label}</span>
              <strong aria-hidden="true">{formatValue(p, current)}</strong>
            </div>
            {p.type === "number" && (
              <input type="range" min={p.min} max={p.max} step={p.step} value={Number(current)} disabled={disabled}
                aria-labelledby={`label-${p.key}`} aria-describedby={descId} aria-valuetext={formatValue(p, current)}
                onChange={(e) => set(p.key, Number(e.target.value))} />
            )}
            {p.type === "boolean" && (
              <div className="th-segmented" role="radiogroup" aria-labelledby={`label-${p.key}`}>
                {[true, false].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={current === v} className={current === v ? "is-active" : ""} disabled={disabled} onClick={() => set(p.key, v)}>{v ? "On" : "Off"}</button>)}
              </div>
            )}
            {p.type === "enum" && (
              <div className="th-segmented" role="radiogroup" aria-labelledby={`label-${p.key}`}>
                {p.options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={current === o.value} className={current === o.value ? "is-active" : ""} disabled={disabled} onClick={() => set(p.key, o.value)}>{o.label}</button>)}
              </div>
            )}
            <p id={descId} className="th-fineprint">{p.description}{p.type === "number" ? ` (${p.min}–${p.max}${p.unit ? ` ${p.unit}` : ""})` : ""}</p>
          </div>
        );
      })}
    </div>
  );
}

export const defaultsOf = (parameters: ParameterDefinition[]): SceneConfig => Object.fromEntries(parameters.map((p) => [p.key, p.default]));
