"""Generate the educational trajectory in data/villin.json. Requires OpenMM and NumPy."""
import json
from pathlib import Path

import numpy as np
from openmm import LangevinMiddleIntegrator, Platform, app, unit


def simulate():
    pdb = app.PDBFile(str(Path(app.__file__).parent / 'data/test.pdb'))
    model = app.Modeller(pdb.topology, pdb.positions)
    model.delete([r for r in model.topology.residues() if r.name in ('HOH', 'Cl')])
    ff = app.ForceField('amber14/protein.ff14SB.xml', 'implicit/obc2.xml')
    system = ff.createSystem(model.topology, nonbondedMethod=app.NoCutoff, constraints=app.HBonds)
    integrator = LangevinMiddleIntegrator(300 * unit.kelvin, 1 / unit.picosecond, 2 * unit.femtoseconds)
    integrator.setRandomNumberSeed(42)
    sim = app.Simulation(model.topology, system, integrator, Platform.getPlatformByName('CPU'), {'Threads': '2'})
    sim.context.setPositions(model.positions)
    sim.minimizeEnergy(maxIterations=300)
    sim.context.setVelocitiesToTemperature(300 * unit.kelvin, 42)
    sim.step(2500)
    frames = []
    for _ in range(100):
        sim.step(100)
        state = sim.context.getState(getPositions=True)
        frames.append(state.getPositions(asNumpy=True).value_in_unit(unit.angstrom))
    return model.topology, np.array(frames)


def extract(topology, coords):
    # Display only the three aromatic core residues. Fit their backbone to frame 1.
    atoms = [a for a in topology.atoms() if a.residue.index in (5, 9, 16) and a.element.symbol != 'H']
    backbone = [a.index for a in atoms if a.name in ('N', 'CA', 'C')]
    ids = [a.index for a in atoms]
    coords -= coords[:, backbone].mean(axis=1, keepdims=True)
    ref = coords[0, backbone].copy()
    for frame in coords:
        u, _, vt = np.linalg.svd(frame[backbone].T @ ref)
        u[:, -1] *= np.linalg.det(u @ vt)
        frame[:] = frame @ u @ vt
    xyz = coords[:, ids]
    xyz -= xyz.mean(axis=(0, 1))
    bonds = [[ids.index(a.index), ids.index(b.index)] for a, b in topology.bonds()
             if a.index in ids and b.index in ids]
    return dict(elements=[a.element.symbol for a in atoms], bonds=bonds,
                frames=xyz.round(3).reshape(len(xyz), -1).tolist())


if __name__ == '__main__':
    target = Path(__file__).resolve().parents[1] / 'data/villin.json'
    target.write_text(json.dumps(extract(*simulate()), separators=(',', ':'), allow_nan=False) + '\n')
