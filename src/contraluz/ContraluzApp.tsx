import AppearancePicker from '../AppearancePicker';

/** Contraluz IV.2 · Resonancia. Se construye por bloques (ver docs/contraluz/plan.md). */
export default function ContraluzApp() {
  return (
    <div className="cl-root" style={{ padding: 40 }}>
      <h1>Contraluz</h1>
      <AppearancePicker />
    </div>
  );
}
