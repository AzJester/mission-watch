// The sign-in page and the setup page. Plain DOM, no framework, so the public
// part of the site stays small.
import './styles/signin.css';

type Attrs = Record<string, string | boolean>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'class') node.className = String(value);
    else if (typeof value === 'boolean') {
      if (value) node.setAttribute(name, '');
    } else node.setAttribute(name, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function brandMark(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, attrs: Record<string, string>) => {
    const node = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    svg.append(node);
  };
  add('circle', { cx: '16', cy: '16', r: '10', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' });
  add('path', { d: 'M16 3v6M16 23v6M3 16h6M23 16h6', stroke: 'currentColor', 'stroke-width': '2' });
  add('circle', { cx: '20.5', cy: '11.5', r: '3', fill: 'var(--accent)' });
  return svg;
}

const root = document.getElementById('signin')!;

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

async function post(path: string, payload: object): Promise<Answer> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, body };
  } catch {
    return { status: 0, body: { error: 'Could not reach the site. Check your connection and try again.' } };
  }
}

function errorOf(answer: Answer): string {
  return typeof answer.body.error === 'string' ? answer.body.error : 'Something went wrong. Try again.';
}

/** Draws one screen: a heading, a line of help, a form, and a place for an error. */
function screen(options: { title: string; help: string; submit: string; fields: HTMLElement[]; footer?: HTMLElement; onSubmit: (setError: (message: string) => void) => Promise<void> }) {
  const error = el('div', { class: 'notice notice--error', role: 'alert', hidden: true });
  const button = el('button', { class: 'button button--primary', type: 'submit' }, options.submit);
  const form = el('form', { novalidate: true }, ...options.fields, error, button);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    error.hidden = true;
    button.disabled = true;
    void options
      .onSubmit((message) => {
        error.textContent = message;
        error.hidden = false;
      })
      .finally(() => {
        button.disabled = false;
      });
  });
  const card = el('div', { class: 'card' }, el('div', { class: 'brand' }, brandMark(), 'Mission Watch'), el('h1', {}, options.title), el('p', {}, options.help), form);
  if (options.footer) card.append(options.footer);
  root.replaceChildren(card);
  form.querySelector<HTMLInputElement>('input:not([type=hidden])')?.focus();
}

function field(label: string, attrs: Attrs): { wrap: HTMLElement; input: HTMLInputElement } {
  const id = `f-${String(attrs.name)}`;
  const input = el('input', { class: 'input', id, ...attrs });
  return { wrap: el('div', { class: 'field' }, el('label', { for: id }, label), input), input };
}

function codeField(): { wrap: HTMLElement; input: HTMLInputElement } {
  const made = field('Six-digit code', {
    name: 'code',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    pattern: '[0-9 ]*',
    maxlength: '7',
    required: true,
  });
  made.input.classList.add('code-input');
  return made;
}

// ---- Sign in ----------------------------------------------------------------

function passwordStep(notice?: string) {
  const name = field('Sign-in name', { name: 'username', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const password = field('Password', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  screen({
    title: 'Sign in',
    help: notice ?? 'Access is by invitation. Use the name and password you set up, then the code from your authenticator app.',
    submit: 'Continue',
    fields: [name.wrap, password.wrap],
    async onSubmit(setError) {
      if (!name.input.value.trim() || !password.input.value) return setError('Enter your sign-in name and password.');
      const answer = await post('/auth/password', { username: name.input.value, password: password.input.value });
      if (answer.status === 200) codeStep();
      else setError(errorOf(answer));
    },
  });
}

function codeStep() {
  const code = codeField();
  const back = el('button', { class: 'linkish', type: 'button' }, 'Use a different name');
  back.addEventListener('click', () => passwordStep());
  screen({
    title: 'Enter your code',
    help: 'Open your authenticator app and type the six-digit code it shows for Mission Watch.',
    submit: 'Sign in',
    fields: [code.wrap],
    footer: el('div', { class: 'row small' }, back),
    async onSubmit(setError) {
      const answer = await post('/auth/code', { code: code.input.value });
      if (answer.status === 200) return window.location.replace('/');
      // A wrong code can be retried; anything else means starting over.
      if (answer.status === 401 && /code is not right/.test(errorOf(answer))) {
        code.input.value = '';
        code.input.focus();
        return setError(errorOf(answer));
      }
      passwordStep(errorOf(answer));
    },
  });
}

// ---- Setup ------------------------------------------------------------------

interface SetupDetails {
  username: string;
  displayName: string;
  choosesPassword: boolean;
  secret: string;
  qr: string;
}

function setupInvalid(message: string) {
  const link = el('a', { class: 'button', href: '/signin' }, 'Go to sign in');
  root.replaceChildren(
    el('div', { class: 'card' }, el('div', { class: 'brand' }, brandMark(), 'Mission Watch'), el('h1', {}, 'This link does not work'), el('p', {}, message), link),
  );
}

function setupAdminPassword(token: string) {
  const password = field('Administrator password', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  screen({
    title: 'Set up the administrator',
    help: 'Enter the administrator password from the host settings to see the authenticator code.',
    submit: 'Continue',
    fields: [password.wrap],
    async onSubmit(setError) {
      const answer = await post('/auth/setup/start', { token, password: password.input.value });
      if (answer.status === 200 && typeof answer.body.secret === 'string') setupAuthenticator(token, answer.body as unknown as SetupDetails, password.input.value);
      else setError(errorOf(answer));
    },
  });
}

function setupAuthenticator(token: string, details: SetupDetails, knownPassword?: string) {
  const image = el('img', { src: details.qr, alt: 'QR code for your authenticator app', width: '176', height: '176' });
  const grouped = details.secret.replace(/(.{4})/g, '$1 ').trim();
  const qr = el('div', { class: 'qr' }, image, el('span', { class: 'small' }, 'Cannot scan? Type this key instead:'), el('code', {}, grouped));
  const steps = el(
    'ol',
    { class: 'steps' },
    el('li', {}, 'Open an authenticator app, such as Microsoft Authenticator, Google Authenticator or 1Password.'),
    el('li', {}, 'Add an account and scan this code.'),
    el('li', {}, details.choosesPassword ? 'Choose a password, then type the six-digit code the app shows.' : 'Type the six-digit code the app shows.'),
  );
  const fields: HTMLElement[] = [steps, qr];
  let password: HTMLInputElement | null = null;
  let confirm: HTMLInputElement | null = null;
  if (details.choosesPassword) {
    // A hidden name field lets password managers file the new password under the right name.
    fields.push(el('input', { type: 'text', name: 'username', autocomplete: 'username', value: details.username, hidden: true, readonly: true }));
    const first = field('Choose a password (12 characters or more)', { name: 'new-password', type: 'password', autocomplete: 'new-password', minlength: '12', required: true });
    const second = field('Type it again', { name: 'confirm-password', type: 'password', autocomplete: 'new-password', required: true });
    password = first.input;
    confirm = second.input;
    fields.push(first.wrap, second.wrap);
  }
  const code = codeField();
  fields.push(code.wrap);
  screen({
    title: `Set up ${details.username}`,
    help: 'You sign in with a password and a code from your phone. Set both up here. This takes about a minute.',
    submit: 'Finish setup',
    fields,
    async onSubmit(setError) {
      if (password && confirm && password.value !== confirm.value) return setError('The two passwords do not match.');
      const answer = await post('/auth/setup/finish', { token, password: password?.value ?? knownPassword ?? '', code: code.input.value });
      if (answer.status === 200) return window.location.replace('/');
      setError(errorOf(answer));
    },
  });
}

async function startSetup() {
  // The token rides after the # so it is never sent to the server in a URL or kept in its logs.
  const token = new URLSearchParams(window.location.hash.slice(1)).get('t') ?? '';
  if (!token) return setupInvalid('The setup link is incomplete. Copy the whole link, including the part after the # sign.');
  const answer = await post('/auth/setup/start', { token });
  if (answer.status === 200 && answer.body.needsPassword === true) return setupAdminPassword(token);
  if (answer.status === 200 && typeof answer.body.secret === 'string') return setupAuthenticator(token, answer.body as unknown as SetupDetails);
  setupInvalid(errorOf(answer));
}

if (window.location.pathname === '/setup') void startSetup();
else passwordStep();
