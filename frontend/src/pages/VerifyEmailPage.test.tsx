import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { signedOut, stubApi } from '../test/stubApi';

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

async function confirm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Confirmar mi email' }));
}

describe('VerifyEmailPage', () => {
  it('abrir el link no verifica la cuenta: espera que la persona confirme', async () => {
    const fetchMock = stubApi({ ...signedOut, 'POST /auth/verify': { status: 204 } });
    renderAt('/verificar-email?token=abc');

    // Es lo que hace el antivirus del correo: carga la página, ejecuta su código y no toca nada.
    await screen.findByText(/Confirmá tu email|Listo, verificamos tu email/);
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/verify', expect.anything());
    expect(screen.getByRole('button', { name: 'Confirmar mi email' })).toBeEnabled();
  });

  it('verifica con el token de la URL al confirmar y ofrece ingresar', async () => {
    const fetchMock = stubApi({ ...signedOut, 'POST /auth/verify': { status: 204 } });
    renderAt('/verificar-email?token=abc');
    await confirm();

    expect(await screen.findByText('Listo, verificamos tu email')).toBeInTheDocument();
    const login = screen.getByRole('link', { name: 'Ingresar' });
    expect(login).toHaveAttribute('href', '/login');
    expect(login).toHaveClass('button--primary');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/verify',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'abc' }) }),
    );
  });

  it('muestra el motivo del 400 y permite reenviar', async () => {
    const fetchMock = stubApi({
      ...signedOut,
      'POST /auth/verify': { status: 400, body: { message: 'El link venció.' } },
      'POST /auth/resend-verification': { status: 202 },
    });
    renderAt('/verificar-email?token=viejo');
    await confirm();

    expect(await screen.findByRole('alert')).toHaveTextContent('El link venció.');
    await userEvent.type(screen.getByLabelText('Email institucional'), 'ana.perez');
    await userEvent.click(screen.getByRole('button', { name: 'Reenviar email de verificación' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Si ana.perez@uade.edu.ar tiene una cuenta sin verificar, te mandamos un link nuevo. Si no lo ves, mirá en spam.',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/resend-verification',
      expect.objectContaining({ body: JSON.stringify({ email: 'ana.perez@uade.edu.ar' }) }),
    );
  });

  it('sin token no llama al servidor ni ofrece confirmar', async () => {
    const fetchMock = stubApi(signedOut);
    renderAt('/verificar-email');

    expect(await screen.findByRole('alert')).toHaveTextContent('Este link no es válido');
    expect(screen.queryByRole('button', { name: 'Confirmar mi email' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/verify', expect.anything());
  });

  it('después de un reenvío aceptado el botón espera un minuto', async () => {
    stubApi({
      ...signedOut,
      'POST /auth/verify': { status: 400, body: { message: 'El link venció.' } },
      'POST /auth/resend-verification': { status: 202 },
    });
    renderAt('/verificar-email?token=viejo');
    await confirm();

    await userEvent.type(await screen.findByLabelText('Email institucional'), 'ana.perez');
    await userEvent.click(screen.getByRole('button', { name: 'Reenviar email de verificación' }));

    expect(await screen.findByRole('button', { name: 'Podés pedir otro en 60 s' })).toBeDisabled();
  });

  it('el login con 403 ofrece reenviar el email a esa cuenta', async () => {
    const fetchMock = stubApi({
      ...signedOut,
      'POST /auth/login': { status: 403, body: { message: 'Verificá tu email.' } },
      'POST /auth/resend-verification': { status: 202 },
    });
    renderAt('/login');

    await userEvent.type(await screen.findByLabelText('Email institucional'), 'ana.perez');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'secreta');
    await userEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Reenviar email de verificación' }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent('ana.perez@uade.edu.ar');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/resend-verification',
      expect.objectContaining({ body: JSON.stringify({ email: 'ana.perez@uade.edu.ar' }) }),
    );
  });

  async function resendWith429(retryAfter: string) {
    stubApi({
      ...signedOut,
      'POST /auth/verify': { status: 400, body: { message: 'Ya se usó.' } },
    });
    // stubApi no manda headers: respondemos el 429 con Retry-After a mano.
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url === '/api/auth/resend-verification'
        ? new Response(JSON.stringify({ message: 'Esperá.' }), {
            status: 429,
            headers: { 'Retry-After': retryAfter },
          })
        : base(url, init),
    );
    renderAt('/verificar-email?token=x');
    await confirm();

    await userEvent.type(await screen.findByLabelText('Email institucional'), 'ana.perez');
    await userEvent.click(screen.getByRole('button', { name: 'Reenviar email de verificación' }));
  }

  it('con 429 (tope por IP) muestra cuánto esperar y deshabilita el botón', async () => {
    await resendWith429('45');

    expect(await screen.findByRole('button', { name: 'Podés pedir otro en 45 s' })).toBeDisabled();
    expect(
      screen.getByText('Hubo demasiados pedidos desde tu red. Probá de nuevo en un rato.'),
    ).toBeInTheDocument();
  });

  it('con una espera larga la muestra en minutos', async () => {
    await resendWith429('601');

    expect(
      await screen.findByRole('button', { name: 'Podés pedir otro en 11 min' }),
    ).toBeDisabled();
  });

  it('un link ya usado (por code) no se muestra como falla del servidor: sugiere ingresar', async () => {
    // El texto puede cambiar: lo que decide es el code.
    stubApi({
      ...signedOut,
      'POST /auth/verify': {
        status: 400,
        body: { message: 'Ese link ya fue usado.', code: 'TOKEN_USED' },
      },
    });
    renderAt('/verificar-email?token=usado');
    await confirm();

    expect(await screen.findByRole('alert')).toHaveTextContent('Ese link ya fue usado.');
    expect(screen.getByRole('link', { name: 'ingresá' })).toHaveAttribute('href', '/login');
  });

  it('un doble toque en Confirmar manda un solo pedido', async () => {
    const fetchMock = stubApi({ ...signedOut, 'POST /auth/verify': { status: 204 } });
    renderAt('/verificar-email?token=doble');

    await userEvent.dblClick(await screen.findByRole('button', { name: 'Confirmar mi email' }));

    expect(await screen.findByText('Listo, verificamos tu email')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/verify')).toHaveLength(1);
  });

  it('en StrictMode tampoco verifica sola y pide la verificación una sola vez', async () => {
    const fetchMock = stubApi({ ...signedOut, 'POST /auth/verify': { status: 204 } });
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/verificar-email?token=strict']}>
          <App />
        </MemoryRouter>
      </StrictMode>,
    );

    const button = await screen.findByRole('button', { name: 'Confirmar mi email' });
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/verify', expect.anything());
    await userEvent.click(button);

    expect(await screen.findByText('Listo, verificamos tu email')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/verify')).toHaveLength(1);
  });
});
