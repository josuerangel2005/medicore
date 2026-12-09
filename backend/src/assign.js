export const OFF_DUTY = 'Fuera de turno';

export function isAvailableDoctor(doctor) {
  return Boolean(doctor) && doctor.status !== OFF_DUTY;
}

export function planReassignment(patients, doctors, fromDoctorName) {
  const pool = doctors
    .filter(isAvailableDoctor)
    .map((d) => ({ id: Number(d.id), name: d.name, count: 0 }))
    .sort((a, b) => a.id - b.id);

  const active = (patients || []).filter((p) => p && p.status !== 'Alta médica');
  for (const p of active) {
    if (p.doc === fromDoctorName) continue;
    const target = pool.find((d) => d.name === p.doc);
    if (target) target.count += 1;
  }

  const plan = [];
  for (const p of active) {
    if (p.doc !== fromDoctorName) continue;
    let target = null;
    if (pool.length) {
      target = pool.reduce((best, d) => (
        d.count < best.count || (d.count === best.count && d.id < best.id) ? d : best
      ), pool[0]);
      target.count += 1;
    }
    plan.push({ id: p.id, to: target ? target.name : null });
  }
  return plan;
}
