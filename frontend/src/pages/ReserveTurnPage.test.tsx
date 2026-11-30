import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { signedIn, stubApi, testUser } from '../test/stubApi';
import type { Building, Departure, Elevator, Reservation } from '../types/api';

const lima: Building = {
  code: 'LIMA',
  name: 'Lima',
  minFloor: -1,
  maxFloor: 5,
  cores: [{ code: 'L1', name: 'Lima 1' }],
  lowFloorsThreshold: 4,
};

const elevator = (code: string, floors: number[], core = 'L1'): Elevator => ({
  code,
  building: 'LIMA',
  core,
  coreName: 'Lima 1',
  floors,
  usage: 'COMMON',
  active: true,
});
// Dos baterías: la 01 no para en el 3 y la 02 no para en el 1 ni en el 5.
const elevators = [elevator('01', [-2, -1, 0, 1, 5]), elevator('02', [-1, 0, 3])];

// 17:32 UTC = 14:32 en Buenos Aires.
const departure = (id: number, code: string, at: string, remainingSeats: number): Departure => ({
  id,
  elevator: code,
  building: 'LIMA',
  departureAt: `2026-09-29T${at}:00Z`,
  capacity: 10,
  remainingSeats,
  bookedSeats: 10 - remainingSeats,
  // La ventana cierra 2 min antes de la salida.
  bookingClosesAt: `2026-09-29T${at.slice(0, 3)}${Number(at.slice(3)) - 2}:00Z`,
  status: 'SCHEDULED',
});
// La oferta ya viene resuelta del servidor: una salida por hora.
const departures = [departure(1, '01', '17:32', 6), departure(2, '01', '17:34', 0)];
const offerFor = (originFloor: number, destinationFloor: number) =>
  `GET /departures?core=L1&origin=${originFloor}&destination=${destinationFloor}`;

const reservation = (overrides: Partial<Reservation> = {}): Reservation => ({
  id: 9,
  departureId: 1,
  elevator: '01',
  coreName: 'Lima 1',
  buildingName: 'Lima',
  departureAt: '2026-09-29T17:32:00Z',
  cancelFreeUntil: '2026-09-29T17:22:00Z',
  checkInOpensAt: '2026-09-29T17:31:00Z',
  seatNumber: 5,
  originFloor: 0,
  destinationFloor: 5,
  status: 'ACTIVE',
  createdAt: '2026-09-29T17:10:00Z',
  cancelCountsAsNoShow: false,
  checkInOutcome: null,
  ...overrides,
});

const routes = {
  ...signedIn(),
  'GET /buildings': { body: [lima] },
  'GET /elevators': { body: elevators },
  'GET /reservations/active': { status: 204 },
  [offerFor(0, 5)]: { body: departures },
};

// Independencia 2: el 33 va del −4 al 11 y no para en el 1 (asignacion.md).
const independencia: Building = {
  code: 'INDEPENDENCIA',
  name: 'Independencia',
  minFloor: -4,
  maxFloor: 11,
  cores: [{ code: 'IND2', name: 'Independencia 2' }],
  lowFloorsThreshold: 4,
};
const elevator33: Elevator = {
  code: '33',
  building: 'INDEPENDENCIA',
  core: 'IND2',
  coreName: 'Independencia 2',
  floors: [-4, -3, -2, -1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  usage: 'COMMON',
  active: true,
};
const ind2Routes = {
  ...routes,
  'GET /buildings': { body: [independencia] },
  'GET /elevators': { body: [elevator33] },
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/reservar']}>
      <App />
    </MemoryRouter>,
  );

const group = (name: string) => within(screen.getByRole('radiogroup', { name }));
const origin = (floor: string) => group('Piso de origen').getByRole('radio', { name: floor });
const destination = (floor: string) => group('Piso de destino').getByRole('radio', { name: floor });
const departureRequests = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/departures'));

async function renderReserve() {
  renderPage();
  await userEvent.click(await screen.findByRole('radio', { name: 'Lima 1' }));
  await userEvent.click(origin('PB'));
}

async function renderInd2From(floor: string) {
  renderPage();
  await userEvent.click(await screen.findByRole('radio', { name: 'Independencia 2' }));
  await userEvent.click(origin(floor));
}

/** Núcleo, origen y destino (PB → 5): con los tres se piden las salidas. */
async function renderSlots() {
  await renderReserve();
  await userEvent.click(destination('5'));
}

/** Elige PB → 5 y la salida de las 14:32, y confirma. */
async function reserveAt1432() {
  await renderSlots();
  await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar turno · 14:32' }));
}

const rejection = (status: number, code: string, message: string) => ({
  status,
  body: { status, code, message, error: 'Conflict', path: '/api/reservations' },
});

describe('ReserveTurnPage', () => {
  // 14:20 en Buenos Aires: las salidas de 14:32 y 14:34 siguen abiertas.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-29T17:20:00Z') });
  });
  afterEach(() => vi.useRealTimers());

  it('explica qué es un núcleo con un ejemplo del catálogo', async () => {
    stubApi(routes);
    renderPage();

    expect(await screen.findByRole('radiogroup', { name: 'Núcleo' })).toHaveAccessibleDescription(
      'Un núcleo es un grupo de ascensores, por ejemplo Lima 1.',
    );
  });

  it('no deja elegir los pisos bajos y dice por qué', async () => {
    stubApi(routes);
    await renderReserve();

    expect(destination('1')).toBeDisabled();
    expect(destination('5')).toBeEnabled();
    expect(
      screen.getByText(
        'Los pisos 1 a 4 que quedan a 4 pisos o menos de tu origen van por escalera.',
      ),
    ).toBeInTheDocument();
  });

  it('asocia el motivo al grupo de pisos para lectores de pantalla', async () => {
    stubApi(routes);
    await renderReserve();

    expect(screen.getByRole('radiogroup', { name: 'Piso de destino' })).toHaveAccessibleDescription(
      'Los pisos 1 a 4 que quedan a 4 pisos o menos de tu origen van por escalera.',
    );
  });

  it('desde el 11 deja elegir los pisos 2, 3 y 4: el viaje es largo', async () => {
    stubApi(ind2Routes);
    await renderInd2From('11');

    expect(destination('2')).toBeEnabled();
    expect(destination('3')).toBeEnabled();
    expect(destination('4')).toBeEnabled();
    expect(screen.queryByText(/van por escalera/)).not.toBeInTheDocument();
  });

  it('desde el 6 los pisos 2, 3 y 4 quedan a 4 pisos o menos: van por escalera', async () => {
    stubApi(ind2Routes);
    await renderInd2From('6');

    expect(destination('2')).toBeDisabled();
    expect(destination('3')).toBeDisabled();
    expect(destination('4')).toBeDisabled();
    expect(destination('PB')).toBeEnabled();
    expect(destination('5')).toBeEnabled();
  });

  it('con umbral 0 no deshabilita pisos ni muestra el motivo', async () => {
    stubApi({ ...routes, 'GET /buildings': { body: [{ ...lima, lowFloorsThreshold: 0 }] } });
    await renderReserve();

    expect(destination('1')).toBeEnabled();
    expect(screen.queryByText(/van por escalera/)).not.toBeInTheDocument();
  });

  it('movilidad reducida puede elegir los pisos bajos', async () => {
    stubApi({ ...routes, ...signedIn({ ...testUser, priority: 'REDUCED_MOBILITY' }) });
    await renderReserve();

    expect(destination('1')).toBeEnabled();
    expect(screen.queryByText(/van por escalera/)).not.toBeInTheDocument();
  });

  it('no ofrece las franjas cuya ventana de reserva ya cerró', async () => {
    stubApi({
      ...routes,
      [offerFor(0, 5)]: {
        body: [
          { ...departure(1, '01', '17:32', 6), bookingClosesAt: '2026-09-29T17:19:00Z' },
          departure(2, '01', '17:34', 5),
        ],
      },
    });
    await renderSlots();

    expect(await screen.findByRole('radio', { name: /^14:34/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^14:32/ })).not.toBeInTheDocument();
  });

  it('la barra cuenta los lugares reservados, no los guardados para prioritarios', async () => {
    // Sin reservas, un común ve 8 libres (2 guardados): la barra tiene que estar vacía.
    stubApi({
      ...routes,
      [offerFor(0, 5)]: {
        body: [{ ...departure(1, '01', '17:32', 8), bookedSeats: 0 }],
      },
    });
    await renderSlots();

    const slot = (await screen.findByRole('radio', { name: /^14:32/ })).closest('label')!;
    expect(slot).toHaveTextContent('8 libres');
    expect(slot.querySelector('.slot__bar > span')).toHaveStyle({ transform: 'scaleX(0)' });
  });

  it('la barra escala según los reservados: 4 de 10 llena el 40 %', async () => {
    stubApi({
      ...routes,
      [offerFor(0, 5)]: { body: [departure(1, '01', '17:32', 6)] },
    });
    await renderSlots();

    const slot = (await screen.findByRole('radio', { name: /^14:32/ })).closest('label')!;
    expect(slot.querySelector('.slot__bar > span')).toHaveStyle({ transform: 'scaleX(0.4)' });
  });

  it('ordena los núcleos como la spec: Lima primero', async () => {
    const ind: Building = {
      code: 'INDEPENDENCIA',
      name: 'Independencia',
      minFloor: -1,
      maxFloor: 5,
      cores: [{ code: 'IND2', name: 'Independencia 2' }],
      lowFloorsThreshold: 4,
    };
    stubApi({
      ...routes,
      'GET /buildings': { body: [ind, lima] },
      'GET /elevators': {
        body: [...elevators, { ...elevator('33', [0, 5], 'IND2'), building: 'INDEPENDENCIA' }],
      },
    });
    renderPage();

    const cores = await screen.findByRole('radiogroup', { name: 'Núcleo' });
    expect(
      within(cores)
        .getAllByRole('radio')
        .map((r) => r.closest('label')!.textContent),
    ).toEqual(['Lima 1', 'Independencia 2']);
  });

  it('con todo elegido reserva y va al turno', async () => {
    const fetchMock = stubApi({ ...routes, 'POST /reservations': { body: reservation() } });
    await renderReserve();

    // El origen solo ofrece los pisos de los ascensores dentro del rango del edificio.
    expect(
      within(screen.getByRole('radiogroup', { name: 'Piso de origen' })).queryByRole('radio', {
        name: '-2',
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirmar turno/ })).toBeDisabled();

    await userEvent.click(destination('5'));
    await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar turno · 14:32' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Tu turno' })).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/reservations' && init?.method === 'POST',
    );
    expect(JSON.parse(post![1]!.body as string)).toEqual({
      departureId: 1,
      originFloor: 0,
      destinationFloor: 5,
    });
    // Queda guardado para precargar la próxima reserva (sin la franja).
    expect(JSON.parse(localStorage.getItem('se:lastTrip')!)).toEqual({
      coreId: 'L1',
      originFloor: 0,
      destinationFloor: 5,
    });
  });

  it('al pie muestra lo elegido y qué falta, asociado al botón', async () => {
    stubApi(routes);
    renderPage();
    const confirm = async () => screen.findByRole('button', { name: /Confirmar turno/ });

    expect(await confirm()).toHaveAccessibleDescription('Falta elegir el núcleo');

    await userEvent.click(screen.getByRole('radio', { name: 'Lima 1' }));
    expect(await confirm()).toHaveAccessibleDescription('Falta elegir el piso de origen');
    expect(screen.getByText('Lima 1', { selector: 'p' })).toBeInTheDocument();

    await userEvent.click(origin('PB'));
    expect(await confirm()).toHaveAccessibleDescription('Falta elegir el piso de destino');

    await userEvent.click(destination('5'));
    expect(await confirm()).toHaveAccessibleDescription('Falta elegir el horario de salida');

    await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));
    expect(await confirm()).toBeEnabled();
    expect(await confirm()).not.toHaveAccessibleDescription();
    expect(screen.getByText('Lima 1 · Piso PB → 5 · 14:32')).toBeInTheDocument();
  });

  it('pide las salidas recién con núcleo, origen y destino', async () => {
    const fetchMock = stubApi(routes);
    await renderReserve();

    expect(departureRequests(fetchMock)).toEqual([]);
    expect(screen.queryByRole('radiogroup', { name: 'Horario de salida' })).not.toBeInTheDocument();

    await userEvent.click(destination('5'));

    expect(
      await screen.findByRole('radiogroup', { name: 'Horario de salida' }),
    ).toBeInTheDocument();
    expect(departureRequests(fetchMock)).toEqual([
      '/api/departures?core=L1&origin=0&destination=5',
    ]);
  });

  it('muestra la oferta ordenada por hora, sin el ascensor, y no deja elegir las completas', async () => {
    stubApi({ ...routes, [offerFor(0, 5)]: { body: [...departures].reverse() } });
    await renderSlots();

    const slots = await screen.findByRole('radiogroup', { name: 'Horario de salida' });
    const [first, full] = within(slots).getAllByRole('radio');
    expect(first).toHaveAccessibleName('14:32 6 libres');
    expect(full).toHaveAccessibleName('14:34 Completo');
    expect(slots).not.toHaveTextContent('Ascensor');
    // Enfocable (aria-disabled) para que se pueda llegar con teclado y oír por qué no se elige.
    expect(full).toHaveAttribute('aria-disabled', 'true');
    expect(full).toBeEnabled();
    await userEvent.click(full);
    expect(full).not.toBeChecked();
  });

  it('cambiar el destino vuelve a pedir las salidas y hay que elegir la franja de nuevo', async () => {
    const fetchMock = stubApi({
      ...routes,
      [offerFor(0, -1)]: { body: [departure(3, '02', '17:32', 3)] },
    });
    await renderSlots();
    await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));

    await userEvent.click(destination('-1'));

    // La misma hora en la oferta nueva es otra salida: no queda elegida.
    expect(await screen.findByRole('radio', { name: '14:32 3 libres' })).not.toBeChecked();
    const confirm = screen.getByRole('button', { name: 'Confirmar turno' });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription('Falta elegir el horario de salida');
    expect(departureRequests(fetchMock)).toEqual([
      '/api/departures?core=L1&origin=0&destination=5',
      '/api/departures?core=L1&origin=0&destination=-1',
    ]);
  });

  it('si la oferta nueva no carga, no queda la lista anterior ni se puede confirmar', async () => {
    stubApi({
      ...routes,
      [offerFor(0, -1)]: { status: 500, body: { message: 'Error interno' } },
    });
    await renderSlots();
    await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));

    await userEvent.click(destination('-1'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Error interno');
    expect(screen.queryByRole('radiogroup', { name: 'Horario de salida' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar turno' })).toBeDisabled();
  });

  it('cambiar el origen saca las salidas y las vuelve a pedir al elegir destino', async () => {
    const fetchMock = stubApi({
      ...routes,
      [offerFor(-1, 5)]: { body: [departure(1, '01', '17:32', 4)] },
    });
    await renderSlots();
    await userEvent.click(await screen.findByRole('radio', { name: /^14:32/ }));

    await userEvent.click(origin('-1'));

    expect(screen.queryByRole('radiogroup', { name: 'Horario de salida' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar turno' })).toBeDisabled();

    await userEvent.click(destination('5'));

    expect(await screen.findByRole('radio', { name: '14:32 4 libres' })).not.toBeChecked();
    expect(departureRequests(fetchMock)).toEqual([
      '/api/departures?core=L1&origin=0&destination=5',
      '/api/departures?core=L1&origin=-1&destination=5',
    ]);
  });

  it('los destinos salen de los ascensores que paran en el origen', async () => {
    stubApi(routes);
    await renderReserve();

    // Desde PB paran los dos: destinos de ambas baterías, sin el origen.
    const destinations = () =>
      within(screen.getByRole('radiogroup', { name: 'Piso de destino' }))
        .getAllByRole('radio')
        .map((r) => r.closest('label')!.textContent);
    expect(destinations()).toEqual(['-1', '1', '3', '5']);

    // Desde el 1 solo para el 01: el 3 deja de ser destino.
    await userEvent.click(origin('1'));
    expect(destinations()).toEqual(['-1', 'PB', '5']);
  });

  it('se elige la franja con el teclado', async () => {
    stubApi(routes);
    await renderSlots();

    const slots = await screen.findByRole('radiogroup', { name: 'Horario de salida' });
    within(slots)
      .getByRole('radio', { name: /^14:32/ })
      .focus();
    await userEvent.keyboard(' ');

    expect(within(slots).getByRole('radio', { name: /^14:32/ })).toBeChecked();
  });

  describe('núcleos disponibles', () => {
    const independencia: Building = {
      code: 'INDEPENDENCIA',
      name: 'Independencia',
      minFloor: -3,
      maxFloor: 10,
      cores: [{ code: 'IND1', name: 'Independencia 1' }],
      lowFloorsThreshold: 4,
    };
    const dedicated = (code: string, usage: Elevator['usage']): Elevator => ({
      ...elevator(code, [0, 5], 'IND1'),
      building: 'INDEPENDENCIA',
      usage,
    });
    const catalogRoutes = (priority: 'NONE' | 'TEACHER' | 'REDUCED_MOBILITY', extra = {}) => ({
      ...routes,
      ...signedIn({ ...testUser, priority }),
      'GET /buildings': {
        body: [{ ...lima, cores: [...lima.cores, { code: 'L2', name: 'Lima 2' }] }, independencia],
      },
      'GET /elevators': {
        body: [
          dedicated('05', 'TEACHERS'),
          dedicated('06', 'REDUCED_MOBILITY'),
          ...elevators,
          // L2 sin ascensores activos: no se ofrece.
          { ...elevator('07', [0, 5], 'L2'), active: false },
        ],
      },
      ...extra,
    });
    const offered = async () => {
      const cores = await screen.findByRole('radiogroup', { name: 'Núcleo' });
      return within(cores)
        .getAllByRole('radio')
        .map((r) => r.closest('label')!.textContent);
    };

    it('un usuario común no ve Independencia 1: sus ascensores son dedicados', async () => {
      stubApi(catalogRoutes('NONE'));
      renderPage();

      expect(await offered()).toEqual(['Lima 1']);
    });

    it('un docente con prioridad vigente ve Independencia 1, con el nombre completo y en orden', async () => {
      stubApi(catalogRoutes('TEACHER'));
      renderPage();

      expect(await offered()).toEqual(['Lima 1', 'Independencia 1']);
    });

    it('movilidad reducida también lo ve', async () => {
      stubApi(catalogRoutes('REDUCED_MOBILITY'));
      renderPage();

      expect(await offered()).toEqual(['Lima 1', 'Independencia 1']);
    });

    it('un núcleo con ascensores comunes y dedicados se ofrece, pero solo con los que puede usar', async () => {
      stubApi(
        catalogRoutes('NONE', {
          'GET /elevators': {
            body: [
              { ...dedicated('05', 'TEACHERS'), floors: [-3, 0, 10] },
              dedicated('08', 'COMMON'),
            ],
          },
        }),
      );
      renderPage();

      expect(await offered()).toEqual(['Independencia 1']);
      await userEvent.click(screen.getByRole('radio', { name: 'Independencia 1' }));
      // Los pisos del ascensor dedicado ajeno (-3 y 10) no cuentan para el origen.
      expect(
        within(screen.getByRole('radiogroup', { name: 'Piso de origen' })).queryByRole('radio', {
          name: '-3',
        }),
      ).not.toBeInTheDocument();
    });

    it('no precarga un último viaje a un núcleo que el usuario ya no puede usar', async () => {
      localStorage.setItem(
        'se:lastTrip',
        JSON.stringify({ coreId: 'IND1', originFloor: 0, destinationFloor: 5 }),
      );
      stubApi(catalogRoutes('NONE'));
      renderPage();

      expect(await offered()).toEqual(['Lima 1']);
      expect(screen.getByRole('radio', { name: 'Lima 1' })).not.toBeChecked();
    });
  });

  it('sin salidas que pueda reservar (p. ej. un ascensor dedicado ajeno) lo dice', async () => {
    stubApi({ ...routes, [offerFor(0, 5)]: { body: [] } });
    await renderSlots();

    expect(
      await screen.findByText(
        'No hay salidas que puedas reservar en este núcleo ahora. Probá en unos minutos.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Horario de salida' })).not.toBeInTheDocument();
  });

  it('si no cargan las salidas muestra el error', async () => {
    stubApi({
      ...routes,
      [offerFor(0, 5)]: { status: 500, body: { message: 'Error interno' } },
    });
    await renderSlots();

    expect(await screen.findByRole('alert')).toHaveTextContent('Error interno');
  });

  it('si no cargan las salidas, Reintentar las vuelve a pedir', async () => {
    let calls = 0;
    stubApi({
      ...routes,
      [offerFor(0, 5)]: () =>
        calls++ ? { body: departures } : { status: 500, body: { message: 'Error interno' } },
    });
    await renderSlots();

    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(
      await screen.findByRole('radiogroup', { name: 'Horario de salida' }),
    ).toBeInTheDocument();
  });

  it('si no carga el catálogo, Reintentar lo vuelve a pedir', async () => {
    let calls = 0;
    stubApi({
      ...routes,
      'GET /buildings': () =>
        calls++ ? { body: [lima] } : { status: 500, body: { message: 'Error interno' } },
    });
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('radio', { name: 'Lima 1' })).toBeInTheDocument();
  });

  it('con un 5xx al confirmar también avisa que no sabe si se confirmó', async () => {
    stubApi({ ...routes, 'POST /reservations': { status: 500, body: { message: 'Error' } } });
    await reserveAt1432();

    expect(await screen.findByRole('alert')).toHaveTextContent('No sabemos si se confirmó');
  });

  describe('rechazos al confirmar, por code', () => {
    it.each([
      ['TURN_FULL', 409, 'La salida está llena. Elegí otra.'],
      [
        'TURN_FULL',
        409,
        'Los lugares que quedan están reservados para prioritarios. Elegí otra salida.',
      ],
      ['ELEVATOR_NOT_BOOKABLE', 422, 'Ese ascensor es exclusivo para docentes.'],
      ['OUTSIDE_BOOKING_WINDOW', 409, 'La salida está fuera de la ventana de reserva.'],
      ['DEPARTURE_NOT_FOUND', 404, 'La salida no existe.'],
    ])(
      '%s: muestra el motivo, recarga las salidas y lleva el foco para elegir otra',
      async (code, status, message) => {
        let departureCalls = 0;
        stubApi({
          ...routes,
          // Al recargar, a la salida de las 14:32 no le queda lugar.
          [offerFor(0, 5)]: () => ({
            body: departureCalls++
              ? [departure(1, '01', '17:32', 0), ...departures.slice(1)]
              : departures,
          }),
          'POST /reservations': rejection(status, code, message),
        });
        await reserveAt1432();

        // La salida llena avisa arriba de la lista, con texto propio.
        expect(await screen.findByRole('alert')).toHaveTextContent(
          code === 'TURN_FULL'
            ? 'Esa salida se llenó. Ya actualizamos los lugares: elegí otra.'
            : message,
        );
        expect(screen.getByText('Horario de salida')).toHaveFocus();
        expect(await screen.findByRole('radio', { name: '14:32 Completo' })).toHaveAttribute(
          'aria-disabled',
          'true',
        );
        expect(screen.getByRole('button', { name: 'Confirmar turno' })).toHaveAccessibleDescription(
          'Falta elegir el horario de salida',
        );
      },
    );

    it.each([
      ['SAME_FLOOR', 'El piso de origen y el de destino son el mismo.'],
      ['FLOOR_OUT_OF_RANGE', 'Alguno de los pisos no existe en el edificio.'],
      ['FLOOR_NOT_SERVED', 'Ese ascensor no para en alguno de los pisos.'],
      ['LOW_FLOOR_DESTINATION', 'Para ir a los pisos 1 a 4 usá la escalera.'],
    ])('%s: muestra el motivo del servidor y pide otro destino', async (code, message) => {
      stubApi({ ...routes, 'POST /reservations': rejection(422, code, message) });
      await reserveAt1432();

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(destination('5')).not.toBeChecked();
      expect(screen.getByRole('button', { name: /Confirmar turno/ })).toHaveAccessibleDescription(
        'Falta elegir el piso de destino',
      );
    });

    it('NO_SHOW_SUSPENDED: dice hasta cuándo no puede reservar, como lo manda el servidor', async () => {
      const message =
        'Por tus faltas de los últimos días no podés reservar hasta el 30/09 a las 14:32.';
      stubApi({ ...routes, 'POST /reservations': rejection(409, 'NO_SHOW_SUSPENDED', message) });
      await reserveAt1432();

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      // Lo elegido queda: no es un problema de la salida ni de los pisos.
      expect(screen.getByRole('radio', { name: /^14:32/ })).toBeChecked();
    });

    it('DAILY_LIMIT_REACHED: muestra el tope del día', async () => {
      stubApi({
        ...routes,
        'POST /reservations': rejection(
          409,
          'DAILY_LIMIT_REACHED',
          'Llegaste al tope de reservas de hoy.',
        ),
      });
      await reserveAt1432();

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Llegaste al tope de reservas de hoy.',
      );
    });

    it('ACTIVE_LIMIT_REACHED: ya tiene un turno (p. ej. de otro dispositivo) y lo ofrece', async () => {
      let mine = 0;
      stubApi({
        ...routes,
        'GET /reservations/active': () =>
          mine++ ? { body: reservation({ id: 7 }) } : { status: 204 },
        'POST /reservations': rejection(
          409,
          'ACTIVE_LIMIT_REACHED',
          'Ya tenés una reserva activa.',
        ),
      });
      await reserveAt1432();

      expect(await screen.findByRole('link', { name: 'Ver mi turno' })).toHaveAttribute(
        'href',
        '/turno/7',
      );
    });

    it('sin conexión avisa que no sabe si se confirmó y deja lo elegido', async () => {
      stubApi({
        ...routes,
        'POST /reservations': () => {
          throw new TypeError('Failed to fetch');
        },
      });
      await reserveAt1432();

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No sabemos si se confirmó. Mirá Inicio antes de reintentar.',
      );
      expect(screen.getByRole('radio', { name: /^14:32/ })).toBeChecked();
    });
  });

  it('con un turno activo no ofrece el formulario y lleva al turno', async () => {
    stubApi({
      ...routes,
      'GET /reservations/active': { body: reservation({ id: 7 }) },
    });
    renderPage();

    expect(await screen.findByText(/Ya tenés un turno activo/)).toHaveTextContent('14:32');
    expect(screen.getByRole('link', { name: 'Ver mi turno' })).toHaveAttribute('href', '/turno/7');
    expect(screen.queryByRole('radiogroup', { name: 'Núcleo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar turno/ })).not.toBeInTheDocument();
  });

  it('si no se puede saber si hay un turno activo, muestra el formulario igual', async () => {
    stubApi({
      ...routes,
      'GET /reservations/active': { status: 500, body: { message: 'Error interno' } },
    });
    renderPage();

    expect(await screen.findByRole('radiogroup', { name: 'Núcleo' })).toBeInTheDocument();
    expect(screen.queryByText(/Ya tenés un turno activo/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('scroll hacia las salidas', () => {
    const scroll = vi.fn();
    // jsdom no implementa scrollIntoView.
    beforeEach(() => {
      scroll.mockReset();
      Element.prototype.scrollIntoView = scroll;
    });
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });

    it('al aparecer las salidas trae solo la primera, sin saltar todo el grupo', async () => {
      stubApi(routes);
      await renderSlots();

      const first = await screen.findByRole('radio', { name: /^14:32/ });
      expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
      expect(scroll.mock.contexts[0]).toBe(first.closest('label'));
    });

    it('con el último viaje precargado no mueve la pantalla', async () => {
      localStorage.setItem(
        'se:lastTrip',
        JSON.stringify({ coreId: 'L1', originFloor: 0, destinationFloor: 5 }),
      );
      stubApi(routes);
      renderPage();

      await screen.findByRole('radio', { name: /^14:32/ });
      expect(scroll).not.toHaveBeenCalled();
    });
  });

  describe('precarga del último viaje', () => {
    const saveTrip = (trip: unknown) => localStorage.setItem('se:lastTrip', JSON.stringify(trip));

    it('abre con el núcleo y los pisos del último viaje; solo falta la franja', async () => {
      saveTrip({ coreId: 'L1', originFloor: 0, destinationFloor: 5 });
      stubApi(routes);
      renderPage();

      await screen.findByRole('radiogroup', { name: 'Piso de destino' });
      expect(destination('5')).toBeChecked();
      expect(screen.getByRole('radio', { name: 'Lima 1' })).toBeChecked();
      expect(origin('PB')).toBeChecked();
      expect(await screen.findByRole('radio', { name: /^14:32/ })).not.toBeChecked();
      expect(screen.getByText(/Usamos tu último viaje/)).toHaveTextContent(
        'Usamos tu último viaje: Lima 1 · PB → 5. Podés cambiarlo abajo.',
      );
      expect(screen.getByRole('button', { name: 'Confirmar turno' })).toHaveAccessibleDescription(
        'Falta elegir el horario de salida',
      );

      // Se puede cambiar: al tocar otro piso el aviso se va.
      await userEvent.click(destination('-1'));
      expect(destination('-1')).toBeChecked();
      expect(screen.queryByText(/Usamos tu último viaje/)).not.toBeInTheDocument();
    });

    it('ignora sin error un destino que ya no sirve ningún ascensor', async () => {
      saveTrip({ coreId: 'L1', originFloor: 0, destinationFloor: 4 });
      stubApi(routes);
      renderPage();

      expect(await screen.findByRole('radiogroup', { name: 'Piso de origen' })).toBeInTheDocument();
      expect(origin('PB')).toBeChecked();
      expect(
        within(screen.getByRole('radiogroup', { name: 'Piso de destino' })).queryByRole('radio', {
          name: '4',
        }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar turno' })).toHaveAccessibleDescription(
        'Falta elegir el piso de destino',
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('ignora un núcleo que ya no existe y abre vacío', async () => {
      saveTrip({ coreId: 'X9', originFloor: 0, destinationFloor: 5 });
      const fetchMock = stubApi(routes);
      renderPage();

      expect(await screen.findByRole('radio', { name: 'Lima 1' })).not.toBeChecked();
      expect(screen.queryByText(/Usamos tu último viaje/)).not.toBeInTheDocument();
      expect(departureRequests(fetchMock)).toEqual([]);
    });

    it('sin viaje guardado, o con un valor roto, abre vacío', async () => {
      localStorage.setItem('se:lastTrip', '{roto');
      stubApi(routes);
      renderPage();

      expect(await screen.findByRole('radio', { name: 'Lima 1' })).not.toBeChecked();
      expect(screen.queryByText(/Usamos tu último viaje/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar turno' })).toHaveAccessibleDescription(
        'Falta elegir el núcleo',
      );
    });
  });
});
