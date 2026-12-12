export function Toggle({ label, checked, onChange, disabled }) {
  return (
    <label className={`sim-toggle${checked ? " is-on" : ""}${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="sim-toggle-track" aria-hidden="true"><span /></span>
      {label}
    </label>
  );
}
