import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AuthBrand } from '../components/AuthBrand';
import { Button } from '../components/Button';
import { LegalFooter } from '../components/LegalFooter';
import { ScreenHeader } from '../components/ScreenHeader';
import { ResendVerification } from '../features/auth/ResendVerification';
import { ApiError, networkErrorMessage, verifyEmail } from '../services/api';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import './AuthPages.css';

type State =
  | { status: 'confirm' }
  | { status: 'sending' }
  | { status: 'ok' }
  | { status: 'error'; message: string; code?: string };

/**
 * Verifica el email con el token del link, `/verificar-email?token=…` (SCREENS.md §02d).
 *
 * Al abrirse no llama al servidor: espera que la persona toque "Confirmar mi email". Los antivirus del correo
 * abren los links en un navegador que ejecuta la página, así que un pedido automático verificaba la cuenta sin
 * que nadie la confirmara.
 */
export function VerifyEmailPage() {
  useDocumentTitle('Verificar email');
  const token = useSearchParams()[0].get('token');
  const [state, setState] = useState<State>(
    token
      ? { status: 'confirm' }
      : { status: 'error', message: 'Este link no es válido. Pedí uno nuevo.' },
  );
  // Un solo pedido por token, aunque se toque dos veces antes de que el botón se deshabilite.
  const sent = useRef(false);

  async function confirm() {
    if (!token || sent.current) return;
    sent.current = true;
    setState({ status: 'sending' });
    try {
      await verifyEmail({ token });
      setState({ status: 'ok' });
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof ApiError ? error.message : networkErrorMessage(),
        code: error instanceof ApiError ? error.code : undefined,
      });
    }
  }

  return (
    <div className="auth-card auth-card--register">
      <ScreenHeader title="Verificar email" backTo="/login" />
      <AuthBrand />
      {(state.status === 'confirm' || state.status === 'sending') && (
        <div className="auth">
          <h2>Confirmá tu email</h2>
          <p className="auth__lead">Tocá el botón para terminar de verificar tu cuenta.</p>
          <Button
            loading={state.status === 'sending'}
            loadingLabel="Verificando tu email…"
            onClick={confirm}
          >
            Confirmar mi email
          </Button>
        </div>
      )}
      {state.status === 'ok' && (
        <div role="status" className="auth">
          <h2>Listo, verificamos tu email</h2>
          <p className="auth__lead">Ya podés ingresar y reservar tu primer turno.</p>
          <Link to="/login" className="button button--primary">
            Ingresar
          </Link>
        </div>
      )}
      {state.status === 'error' && (
        <div className="auth">
          <p role="alert" className="auth__alert">
            {state.message}
          </p>
          {state.code === 'TOKEN_USED' && (
            <p className="auth__lead">
              Si ya verificaste tu email, <Link to="/login">ingresá</Link>.
            </p>
          )}
          <p className="auth__lead">Pedí un link nuevo a tu email institucional.</p>
          <ResendVerification />
        </div>
      )}
      <LegalFooter />
    </div>
  );
}
