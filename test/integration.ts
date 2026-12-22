import http from 'node:http';
import path from 'node:path';
import * as ipp from '@sealsystems/ipp';
import { expect } from 'chai';
import type { Context } from 'mocha';
import { tests } from '@iobroker/testing';

tests.integration(path.resolve(__dirname, '../..'), {
    controllerVersion: '7.2.2',
    defineAdditionalTests: ({ suite, it }) => {
        suite('Supply measurements', getHarness => {
            it('invalidates an obsolete reading on a real IPP poll and preserves its custom settings', async function (this: Context) {
                this.timeout(30000);
                const harness = getHarness();
                const server = http.createServer((request, response) => {
                    request.resume();
                    request.on('end', () => {
                        response.writeHead(200, { 'content-type': 'application/ipp' });
                        response.end(
                            ipp.serialize({
                                version: '2.0',
                                statusCode: 'successful-ok',
                                id: 1,
                                'printer-attributes-tag': { 'marker-names': ['Color'], 'marker-levels': [65] },
                            }),
                        );
                    });
                });
                await new Promise<void>((resolve, reject) => {
                    server.once('error', reject);
                    server.listen(0, '127.0.0.1', resolve);
                });
                try {
                    const address = server.address();
                    if (!address || typeof address === 'string') {
                        throw new Error('Loopback IPP fixture did not bind');
                    }
                    if (await harness.objects.fileExists('ipp.0', 'printer-config.json')) {
                        await harness.objects.unlinkAsync('ipp.0', 'printer-config.json');
                    }
                    await harness.changeAdapterConfig('ipp', {
                        native: { printers: [{ id: 'office', host: '127.0.0.1', port: address.port }] },
                    });
                    const obsolete = 'ipp.0.office.supplies.0_black';
                    const replacement = 'ipp.0.office.supplies.0_color';
                    const unrelated = 'ipp.0.office.supplies.0_note';
                    const custom = { history: { enabled: true } };
                    await harness.objects.setObjectAsync(obsolete, {
                        type: 'state',
                        common: {
                            name: 'Black',
                            type: 'number',
                            role: 'value',
                            read: true,
                            write: false,
                            unit: '%',
                            min: 0,
                            max: 100,
                            custom,
                        },
                        native: {},
                        from: 'system.adapter.ipp.0',
                    });
                    await harness.objects.setObjectAsync(unrelated, {
                        type: 'state',
                        common: {
                            name: 'My note',
                            type: 'number',
                            role: 'value',
                            read: true,
                            write: false,
                            unit: '%',
                            min: 0,
                            max: 100,
                        },
                        native: {},
                        from: 'system.adapter.javascript.0',
                    });
                    await harness.states.setStateAsync(unrelated, { val: 88, ack: true });
                    await harness.states.setStateAsync(obsolete, { val: 10, ack: true });
                    await harness.startAdapterAndWait();
                    for (let attempt = 0; attempt < 50; attempt++) {
                        if ((await harness.states.getStateAsync(obsolete))?.val === null) {
                            break;
                        }
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                    const stale = await harness.states.getStateAsync(obsolete);
                    const current = await harness.states.getStateAsync(replacement);
                    expect(stale?.val).to.equal(null);
                    expect(stale?.ack).to.equal(true);
                    expect(current?.val).to.equal(65);
                    expect((await harness.states.getStateAsync(unrelated))?.val).to.equal(88);
                    const object = await harness.objects.getObject(obsolete);
                    expect(object?.common).to.have.property('custom').deep.equal(custom);
                } finally {
                    try {
                        await harness.stopAdapter();
                    } finally {
                        await new Promise<void>(resolve => server.close(() => resolve()));
                    }
                }
            });
        });

        suite('Legacy printer configuration', getHarness => {
            it('preserves custom states while migrating and cleaning printer objects', async function (this: Context) {
                this.timeout(30000);
                const harness = getHarness();
                const storageId = 'ipp.0.info.printerConfig';
                if (await harness.objects.fileExists('ipp.0', 'printer-config.json')) {
                    await harness.objects.unlinkAsync('ipp.0', 'printer-config.json');
                }
                if (await harness.objects.fileExists(storageId, 'printers.json')) {
                    await harness.objects.unlinkAsync(storageId, 'printers.json');
                }
                await harness.objects.setObjectAsync('ipp.0.info', {
                    type: 'device',
                    common: { name: 'info' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.info.details', {
                    type: 'channel',
                    common: { name: 'Legacy details' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.info.details.status', {
                    type: 'channel',
                    common: { name: 'Legacy status' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.info.details.status.customState', {
                    type: 'state',
                    common: {
                        name: 'Custom legacy state',
                        type: 'string',
                        role: 'text',
                        read: true,
                        write: false,
                        custom: { history: { enabled: true } },
                    },
                    native: {},
                });
                await harness.objects.setObjectAsync(storageId, {
                    type: 'meta',
                    common: { name: 'Printer configuration storage', type: 'meta.user' },
                    native: {},
                    from: 'system.adapter.ipp.0',
                });
                await new Promise<void>((resolve, reject) => {
                    harness.objects.writeFile(
                        storageId,
                        'printers.json',
                        JSON.stringify([
                            { id: 'info', label: 'Legacy printer', host: '127.0.0.1', port: 1 },
                            { id: 'Printer', host: '127.0.0.1', port: 1 },
                            { id: 'printer', host: '127.0.0.1', port: 1 },
                            { id: 'Plain', host: '127.0.0.1', port: 1 },
                            { id: 'plain', host: '127.0.0.1', port: 1 },
                        ]),
                        (error: NodeJS.ErrnoException | null) => (error ? reject(error) : resolve()),
                    );
                });
                await harness.objects.setObjectAsync('ipp.0.printer', {
                    type: 'device',
                    common: { name: 'Stale duplicate printer' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.printer.status', {
                    type: 'channel',
                    common: { name: 'Stale duplicate status' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.printer.status.userNote', {
                    type: 'state',
                    common: {
                        name: 'Custom duplicate state',
                        type: 'string',
                        role: 'text',
                        read: true,
                        write: false,
                        custom: { history: { enabled: true } },
                    },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.plain', {
                    type: 'device',
                    common: { name: 'Unprotected stale duplicate printer' },
                    native: {},
                });
                await harness.objects.setObjectAsync('ipp.0.plain.status', {
                    type: 'channel',
                    common: { name: 'Unprotected stale duplicate status' },
                    native: {},
                });
                await harness.changeAdapterConfig('ipp', {
                    native: { printers: [] },
                });

                const printerOffline = new Promise<void>((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('Legacy printer was not polled')), 20000);
                    harness.on('stateChange', (id, state) => {
                        if (id === 'ipp.0.info.status.online' && state?.val === false) {
                            clearTimeout(timeout);
                            resolve();
                        }
                    });
                });
                await harness.startAdapterAndWait();
                await printerOffline;
                expect(await harness.objects.getObject('ipp.0.printer')).to.exist;
                expect(await harness.objects.getObject('ipp.0.printer.status.userNote')).to.exist;
                expect(await harness.objects.getObject('ipp.0.info.details.status')).to.exist;
                expect(await harness.objects.getObject('ipp.0.info.details.status.customState')).to.exist;
                expect(await harness.objects.getObject('ipp.0.plain')).to.not.exist;
                const legacyPrinter = await harness.objects.getObject('ipp.0.info');
                expect(legacyPrinter?.common.name).to.equal('Legacy printer');
                expect(legacyPrinter?.common.statusStates).to.deep.equal({ onlineId: 'status.online' });

                expect(await harness.objects.getObject(storageId)).to.not.exist;
                expect(await harness.objects.fileExists(storageId, 'printers.json')).to.equal(false);
                expect(await harness.objects.fileExists('ipp.0', 'printer-config.json')).to.equal(true);
                const storedConfig = await new Promise<string | Buffer>((resolve, reject) => {
                    harness.objects.readFile(
                        'ipp.0',
                        'printer-config.json',
                        (error: NodeJS.ErrnoException | null, data?: Buffer | string) => {
                            if (error) {
                                reject(error);
                            } else if (data === undefined) {
                                reject(new Error('Stored printer configuration was empty'));
                            } else {
                                resolve(data);
                            }
                        },
                    );
                });
                expect(JSON.parse(storedConfig.toString())).to.deep.equal([
                    { id: 'info', label: 'Legacy printer', host: '127.0.0.1', port: 1 },
                    { id: 'Printer', host: '127.0.0.1', port: 1 },
                    { id: 'Plain', host: '127.0.0.1', port: 1 },
                ]);
            });
        });
    },
});
