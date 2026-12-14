// The small form pieces the audit and assurance screens share.
export const FIELD = "w-full rounded-lg border border-[var(--medtrak-border)] bg-transparent px-2 py-2 text-sm text-[var(--medtrak-text)] [&>option]:text-slate-900";
export const BUTTON = "min-h-10 rounded-xl border border-[var(--medtrak-border)] px-3 text-sm font-semibold hover:bg-[var(--medtrak-bg)] disabled:opacity-40";
export const PRIMARY = "min-h-10 rounded-xl bg-[var(--medtrak-accent)] px-4 text-sm font-bold text-white disabled:opacity-40";

export const Label = ({ text, children }) => <label className="block text-xs font-bold">{text}<div className="mt-1 font-normal">{children}</div></label>;

export function PersonSelect({ staff, value, onChange, none = "Not set" }) {
  return (
    <select className={FIELD} value={value || ""} onChange={(e) => { const p = staff.find((s) => s.uid === e.target.value); onChange(p ? { uid: p.uid, name: p.displayName } : null); }}>
      <option value="">{none}</option>
      {staff.map((s) => <option key={s.uid} value={s.uid}>{s.displayName}</option>)}
    </select>
  );
}
