import { expect } from 'chai';
import type { PrinterSupply } from '../../src/lib/printerIpp';
import { markOffline, publishSnapshot } from '../../src/lib/printerState';

function makeAdapter(storage = { states: new Map<string, unknown>(), objects: new Map<string, unknown>() }): {
    states: Map<string, unknown>;
    objects: Map<string, unknown>;
    namespace: string;
    setObjectNotExistsAsync: (id: string, object: unknown) => Promise<void>;
    getObjectAsync: (id: string) => Promise<ioBroker.Object | null | undefined>;
    setObjectAsync: (id: string, object: unknown) => Promise<void>;
    extendObjectAsync: (id: string, object: unknown) => Promise<void>;
    setStateAsync: (id: string, state: unknown) => Promise<void>;
    getStatesOfAsync: (parentDevice: string, parentChannel?: string) => Promise<ioBroker.StateObject[]>;
} {
    const { states, objects } = storage;
    return {
        states,
        objects,
        namespace: 'ipp.0',
        setObjectNotExistsAsync: (id: string, object: unknown) =>
            Promise.resolve(objects.has(id) ? undefined : objects.set(id, object)).then(() => undefined),
        getObjectAsync: id => Promise.resolve((objects.get(id) as ioBroker.Object | undefined) ?? null),
        setObjectAsync: (id, object) => Promise.resolve(objects.set(id, object)).then(() => undefined),
        extendObjectAsync: (id: string, object: unknown) => {
            const existing = objects.get(id) as { common?: { states?: Record<number, string> } } | undefined;
            const extension = object as { common: { states: Record<number, string> } };
            objects.set(id, {
                ...existing,
                common: { ...existing?.common, states: { ...existing?.common?.states, ...extension.common.states } },
            });
            return Promise.resolve();
        },
        setStateAsync: (id: string, state: unknown) => Promise.resolve(states.set(id, state)).then(() => undefined),
        getStatesOfAsync: (parentDevice: string, parentChannel?: string) =>
            Promise.resolve(
                [...objects.keys()]
                    .filter(id => id.startsWith(`${parentDevice}.${parentChannel ?? ''}.`))
                    .map(_id => ({ ...(objects.get(_id) as ioBroker.StateObject), _id: `ipp.0.${_id}` })),
            ),
    };
}

describe('printerState', () => {
    it('creates the online state object before marking an uninitialized printer offline', async () => {
        const adapter = makeAdapter();

        await markOffline(adapter, { id: 'office' });

        expect(adapter.objects.get('office.status.online')).to.deep.equal({
            type: 'state',
            common: { name: 'Online', type: 'boolean', role: 'indicator', read: true, write: false },
            native: {},
        });
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: false, ack: true });
        expect(adapter.objects.get('office.status.unreach')).to.deep.equal({
            type: 'state',
            common: {
                name: 'Unreachable',
                type: 'boolean',
                role: 'indicator.maintenance.unreach',
                read: true,
                write: false,
            },
            native: {},
        });
        expect(adapter.states.get('office.status.unreach')).to.deep.equal({ val: true, ack: true });
    });

    it('publishes status and supply values as acknowledged states', async () => {
        const adapter = makeAdapter();
        await publishSnapshot(
            adapter,
            { id: 'office' },
            {
                online: true,
                status: 'printing',
                printerState: 4,
                model: 'HP Printer',
                counters: { pagesCompleted: 100, impressionsCompleted: null, mediaSheetsCompleted: null },
                supplies: [
                    {
                        description: 'Black toner',
                        sourceName: 'Schwarze Patrone',
                        level: 70,
                        maxLevel: 100,
                        unit: 14,
                        markerType: 'toner',
                    },
                ],
                details: [
                    { id: 'printer_location', name: 'Printer location', value: 'Office' },
                    { id: 'queued_job_count', name: 'Queued jobs', value: 2 },
                ],
            },
        );
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: true, ack: true });
        expect(adapter.states.get('office.status.unreach')).to.deep.equal({ val: false, ack: true });
        expect(adapter.states.get('office.status.message')).to.deep.equal({ val: 'printing', ack: true });
        expect(adapter.states.get('office.status.state')).to.deep.equal({ val: 4, ack: true });
        expect(adapter.states.get('office.status.model')).to.deep.equal({ val: 'HP Printer', ack: true });
        expect(adapter.states.get('office.counters.pages_completed')).to.deep.equal({ val: 100, ack: true });
        expect(adapter.states.get('office.supplies.0_schwarze_patrone')).to.deep.equal({ val: 70, ack: true });
        expect(
            (adapter.objects.get('office.supplies.0_schwarze_patrone') as ioBroker.StateObject).common.name,
        ).to.equal('Black toner');
        expect(adapter.states.get('office.details.printer_location')).to.deep.equal({ val: 'Office', ack: true });
        expect(adapter.states.get('office.details.queued_job_count')).to.deep.equal({ val: 2, ack: true });
    });

    it('keeps the last supply reading when the next successful poll lacks supply data', async () => {
        const adapter = makeAdapter();
        const printer = { id: 'office' };
        await publishSnapshot(adapter, printer, {
            online: true,
            status: 'printing',
            printerState: 4,
            counters: { pagesCompleted: 100, impressionsCompleted: null, mediaSheetsCompleted: null },
            supplies: [{ description: 'Black toner', level: 70, maxLevel: 100, unit: 14, markerType: 'toner' }],
            details: [{ id: 'printer_location', name: 'Printer location', value: 'Office' }],
        });
        await publishSnapshot(adapter, printer, {
            online: true,
            status: null,
            printerState: null,
            counters: {},
            supplies: [],
            details: [],
        });
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: true, ack: true });
        expect(adapter.states.get('office.status.message')).to.deep.equal({ val: null, ack: true });
        expect(adapter.states.get('office.status.state')).to.deep.equal({ val: null, ack: true });
        expect(adapter.states.get('office.counters.pages_completed')).to.deep.equal({ val: null, ack: true });
        expect(adapter.states.get('office.supplies.0_black_toner')).to.deep.equal({ val: 70, ack: true });
        expect(adapter.states.get('office.details.printer_location')).to.deep.equal({ val: null, ack: true });
    });

    it('clears positively replaced supply readings after a restart without deleting history settings', async () => {
        const first = makeAdapter();
        const printer = { id: 'office' };
        const supply = (description: string, sourceIndex: number, level: number): PrinterSupply => ({
            description,
            sourceIndex,
            level,
            maxLevel: 100,
            unit: 14,
            markerType: 'toner',
        });
        await publishSnapshot(first, printer, {
            online: true,
            supplies: [supply('Black', 0, 10), supply('Color', 1, 20), supply('Extra', 2, 55)],
        });
        const oldBlack = first.objects.get('office.supplies.0_black') as ioBroker.StateObject;
        oldBlack.common.custom = { history: { enabled: true } };
        oldBlack.from = 'system.adapter.admin.0';
        const next = makeAdapter(first);
        await publishSnapshot(next, printer, {
            online: true,
            supplies: [supply('Color', 0, 30), supply('Black', 1, 40)],
        });
        expect(next.states.get('office.supplies.0_black')).to.deep.equal({ val: null, ack: true });
        expect(next.states.get('office.supplies.1_color')).to.deep.equal({ val: null, ack: true });
        expect(next.states.get('office.supplies.0_color')).to.deep.equal({ val: 30, ack: true });
        expect(next.states.get('office.supplies.1_black')).to.deep.equal({ val: 40, ack: true });
        expect(next.states.get('office.supplies.2_extra')).to.deep.equal({ val: 55, ack: true });
        expect(next.objects.get('office.supplies.0_black')).to.equal(oldBlack);
        expect(oldBlack.common.custom).to.deep.equal({ history: { enabled: true } });
    });

    it('does not use ambiguous or invalid markers to invalidate a valid prior reading', async () => {
        const adapter = makeAdapter();
        const printer = { id: 'office' };
        const supply = (description: string, sourceIndex: number, level: number): PrinterSupply => ({
            description,
            sourceIndex,
            level,
            maxLevel: 100,
            unit: 14,
            markerType: 'toner',
        });
        await publishSnapshot(adapter, printer, {
            online: true,
            supplies: [supply('Black', 0, 10), supply('Color', 1, 20)],
        });
        await publishSnapshot(adapter, printer, {
            online: true,
            supplies: [supply('Red', 0, 30), supply('Blue', 0, 40), supply('Green', 1, -1)],
        });
        expect(adapter.states.get('office.supplies.0_black')).to.deep.equal({ val: 10, ack: true });
        expect(adapter.states.get('office.supplies.1_color')).to.deep.equal({ val: 20, ack: true });
        expect(adapter.states.has('office.supplies.0_red')).to.equal(false);
        expect(adapter.states.has('office.supplies.0_blue')).to.equal(false);
    });

    it('clears missing counters and details after a restart using stored state objects', async () => {
        const firstRun = makeAdapter();
        await publishSnapshot(
            firstRun,
            { id: 'office' },
            {
                online: true,
                counters: { pagesCompleted: 10 },
                details: [{ id: 'printer_location', name: 'Printer location', value: 'Office' }],
            },
        );

        const restarted = makeAdapter({ states: firstRun.states, objects: firstRun.objects });
        await publishSnapshot(restarted, { id: 'office' }, { online: true, counters: {}, details: [] });

        expect(firstRun.states.get('office.counters.pages_completed')).to.deep.equal({ val: null, ack: true });
        expect(firstRun.states.get('office.details.printer_location')).to.deep.equal({ val: null, ack: true });
    });

    it('updates detail metadata when a printer changes an attribute type', async () => {
        const adapter = makeAdapter();
        const printer = { id: 'office' };
        await publishSnapshot(adapter, printer, {
            online: true,
            details: [{ id: 'queued_job_count', name: 'Queued jobs', value: 3 }],
        });
        const acl: ioBroker.StateACL = {
            owner: 'system.user.admin',
            ownerGroup: 'system.group.administrator',
            object: 0o660,
            state: 0o660,
        };
        const existingObject = adapter.objects.get('office.details.queued_job_count') as ioBroker.StateObject;
        adapter.objects.set('office.details.queued_job_count', { ...existingObject, acl });

        await publishSnapshot(adapter, printer, {
            online: true,
            details: [{ id: 'queued_job_count', name: 'Queued jobs', value: 'unavailable' }],
        });

        expect(adapter.objects.get('office.details.queued_job_count')).to.include({
            type: 'state',
        });
        expect((adapter.objects.get('office.details.queued_job_count') as ioBroker.StateObject).common).to.include({
            type: 'string',
            role: 'text',
        });
        expect(
            (adapter.objects.get('office.details.queued_job_count') as ioBroker.StateObject).common,
        ).to.not.have.property('unit');
        expect((adapter.objects.get('office.details.queued_job_count') as ioBroker.StateObject).acl).to.deep.equal(acl);
        expect(adapter.states.get('office.details.queued_job_count')).to.deep.equal({ val: 'unavailable', ack: true });
    });

    it('keeps the last known readings when the printer goes offline', async () => {
        const adapter = makeAdapter();
        const printer = { id: 'office' };
        await publishSnapshot(adapter, printer, {
            online: true,
            status: 'idle',
            printerState: 3,
            counters: { pagesCompleted: 20, impressionsCompleted: null, mediaSheetsCompleted: null },
            supplies: [{ description: 'Black toner', level: 0, maxLevel: 100, unit: 14, markerType: 'toner' }],
        });
        await markOffline(adapter, printer);
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: false, ack: true });
        expect(adapter.states.get('office.status.state')).to.deep.equal({ val: 0, ack: true });
        expect(
            (adapter.objects.get('office.status.state') as { common: { states: Record<number, string> } }).common
                .states[0],
        ).to.equal('off');
        expect(adapter.states.get('office.status.message')).to.deep.equal({ val: 'idle', ack: true });
        expect(adapter.states.get('office.counters.pages_completed')).to.deep.equal({ val: 20, ack: true });
        expect(adapter.states.get('office.supplies.0_black_toner')).to.deep.equal({ val: 0, ack: true });
    });

    it('keeps the last known readings when an offline poll result arrives', async () => {
        const adapter = makeAdapter();
        const printer = { id: 'office' };
        await publishSnapshot(adapter, printer, {
            online: true,
            status: 'idle',
            printerState: 3,
            counters: { pagesCompleted: 20, impressionsCompleted: null, mediaSheetsCompleted: null },
            supplies: [{ description: 'Black toner', level: 45.25, maxLevel: 100, unit: 14, markerType: 'toner' }],
        });
        await publishSnapshot(adapter, printer, { online: false });
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: false, ack: true });
        expect(adapter.states.get('office.status.unreach')).to.deep.equal({ val: true, ack: true });
        expect(adapter.states.get('office.status.state')).to.deep.equal({ val: 0, ack: true });
        expect(adapter.states.get('office.status.message')).to.deep.equal({ val: 'idle', ack: true });
        expect(adapter.states.get('office.counters.pages_completed')).to.deep.equal({ val: 20, ack: true });
        expect(adapter.states.get('office.supplies.0_black_toner')).to.deep.equal({ val: 45.25, ack: true });
    });

    it('creates the off state when the printer is offline before the first successful poll', async () => {
        const adapter = makeAdapter();
        await markOffline(adapter, { id: 'office' });
        expect(adapter.states.get('office.status.online')).to.deep.equal({ val: false, ack: true });
        expect(adapter.states.get('office.status.state')).to.deep.equal({ val: 0, ack: true });
    });
});
