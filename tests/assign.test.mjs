import test from 'node:test';
import assert from 'node:assert/strict';
import { OFF_DUTY, isAvailableDoctor, planReassignment } from '../backend/src/assign.js';

test('assign: respeta el turno y la carga equitativa entre médicos activos', () => {
  const doctors = [
    { id: 2, name: 'Dra. B', status: 'En consulta' },
    { id: 3, name: 'Dr. C', status: 'En consulta' },
    { id: 1, name: 'Dr. A', status: OFF_DUTY }
  ];
  const patients = [
    { id: 'P-1', doc: 'Dr. A', status: 'Estable' },
    { id: 'P-2', doc: 'Dr. A', status: 'Crítico' },
    { id: 'P-3', doc: 'Dra. B', status: 'Estable' }
  ];
  const plan = planReassignment(patients, doctors, 'Dr. A');
  assert.deepEqual(plan, [
    { id: 'P-1', to: 'Dr. C' },
    { id: 'P-2', to: 'Dra. B' }
  ]);
});

test('assign: empata por el id más bajo', () => {
  const doctors = [
    { id: 7, name: 'Dr. Siete', status: 'En consulta' },
    { id: 4, name: 'Dr. Cuatro', status: 'En cirugía' }
  ];
  const patients = [{ id: 'P-9', doc: 'Dr. A', status: 'Estable' }];
  const plan = planReassignment(patients, doctors, 'Dr. A');
  assert.deepEqual(plan, [{ id: 'P-9', to: 'Dr. Cuatro' }]);
});

test('assign: sin médicos activos los pacientes quedan sin asignar', () => {
  const doctors = [{ id: 1, name: 'Dr. Solo', status: OFF_DUTY }];
  const patients = [{ id: 'P-5', doc: 'Dr. A', status: 'Estable' }];
  const plan = planReassignment(patients, doctors, 'Dr. A');
  assert.deepEqual(plan, [{ id: 'P-5', to: null }]);
});

test('assign: los pacientes de alta no se reasignan', () => {
  const doctors = [{ id: 2, name: 'Dra. B', status: 'En consulta' }];
  const patients = [
    { id: 'P-1', doc: 'Dr. A', status: 'Alta médica' },
    { id: 'P-2', doc: 'Dr. A', status: 'Estable' }
  ];
  assert.equal(isAvailableDoctor(doctors[0]), true);
  assert.equal(isAvailableDoctor({ status: OFF_DUTY }), false);
  const plan = planReassignment(patients, doctors, 'Dr. A');
  assert.deepEqual(plan, [{ id: 'P-2', to: 'Dra. B' }]);
});
