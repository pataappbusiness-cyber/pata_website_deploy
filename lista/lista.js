// The two links of the waitlist e-mails: /lista/#a=confirmar&t=<token> and /lista/#a=sair&t=<token>. The token travels after '#', so
// it reaches no server log. Confirming needs the button, so an e-mail scanner that opens the link joins nobody. Leaving happens as the
// page opens (Anexo 3 §15: «um só toque»).
// ponytail: a mail scanner that runs scripts would remove the person; put the button back for «sair» if that is ever seen.
'use strict';

(function () {
  const ENDPOINT = 'https://wwutbkozdppmeieosywa.supabase.co/functions/v1/waitlist-signup';
  const INVALID = 'Esta ligação já não é válida.';
  // the annex has no text for a full list or a failed request
  const FULL = 'A lista de espera já não tem lugares.';
  const FAILED = 'Não conseguimos concluir. Tenta outra vez daqui a pouco.';
  const MODES = {
    confirmar: { action: 'confirm', button: 'Confirmar', done: 'Estás na lista de espera. Avisamos-te por email quando a PATA abrir.' },
    sair: { action: 'leave', button: 'Sair da lista de espera', done: 'Saíste da lista de espera. Apagámos o teu email e não voltamos a escrever-te.', onOpen: true },
  };
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('t');
  const mode = MODES[params.get('a')];
  const status = document.getElementById('estado');
  const button = document.getElementById('acao');
  if (!mode || !token) {
    status.textContent = INVALID;
    return;
  }

  async function send() {
    button.disabled = true;
    let message = FAILED;
    let finished = false;
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode.action, token }),
      });
      const data = await response.json().catch(() => ({}));
      finished = true;
      if (response.ok && data.ok) message = mode.done;
      else if (data.error === 'full') message = FULL;
      else if (data.error === 'unknown_link' || data.field === 'token') message = INVALID;
      else finished = false;
    } catch (e) {
      // offline: the button stays, to try again
    }
    status.textContent = message;
    button.hidden = finished;
    button.disabled = false;
  }

  button.textContent = mode.button;
  button.addEventListener('click', send);
  if (mode.onOpen) send();
  else button.hidden = false;
})();
