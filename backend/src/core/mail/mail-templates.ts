import { asRecord } from '../security/org-policy';

export const MAIL_TEMPLATE_KEYS = ['invite', 'reset', 'overdue', 'weekly', 'deployment'] as const;
export type MailTemplateKey = (typeof MAIL_TEMPLATE_KEYS)[number];
export type MailLang = 'es' | 'en';

export type MailTemplate = { subject: string; body: string };

const SPANISH: Record<MailTemplateKey, MailTemplate> = {
  invite: {
    subject: 'Tu acceso a Task Forge ({{org}})',
    body: 'Hola, {{name}}\n\nTienes acceso a Task Forge en {{org}}. Abre el enlace y crea tu contraseña.\n\n{{url}}\n\nEl enlace vale 7 días y solo se puede usar una vez.\n{{extra}}',
  },
  reset: {
    subject: 'Nueva contraseña de Task Forge ({{org}})',
    body: 'Hola, {{name}}\n\nPediste una contraseña nueva en {{org}}. Cuando elijas otra, la anterior deja de valer.\n\n{{url}}\n\nEl enlace vale 7 días y solo se puede usar una vez.',
  },
  overdue: {
    subject: 'Tarea vencida',
    body: 'La tarea «{{title}}» está vencida y es de prioridad {{priority}}.{{unassigned}}',
  },
  weekly: {
    subject: 'Resumen de la semana',
    body: '{{org}}: {{completed}} tareas completadas en 7 días, {{overdue}} vencidas, {{assets}} activos en uso.',
  },
  deployment: {
    subject: 'Cambio de personal',
    body: '{{person}}: {{change}}',
  },
};

const ENGLISH: Record<MailTemplateKey, MailTemplate> = {
  invite: {
    subject: 'Your access to Task Forge ({{org}})',
    body: 'Hello, {{name}}\n\nYou have access to Task Forge at {{org}}. Open the link and create your password.\n\n{{url}}\n\nThe link lasts 7 days and can be used once.\n{{extra}}',
  },
  reset: {
    subject: 'New Task Forge password ({{org}})',
    body: 'Hello, {{name}}\n\nYou asked for a new password at {{org}}. When you choose another one, the previous password stops working.\n\n{{url}}\n\nThe link lasts 7 days and can be used once.',
  },
  overdue: {
    subject: 'Overdue task',
    body: 'The task “{{title}}” is overdue and its priority is {{priority}}.{{unassigned}}',
  },
  weekly: {
    subject: 'Weekly summary',
    body: '{{org}}: {{completed}} tasks completed in 7 days, {{overdue}} overdue, {{assets}} assets in use.',
  },
  deployment: {
    subject: 'Staff change',
    body: '{{person}}: {{change}}',
  },
};

export function mailLanguage(value: unknown): MailLang {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.toLowerCase().startsWith('en') ? 'en' : 'es';
}

/** Idioma de los avisos automáticos. Lo fija informática al guardar los textos. */
export function storedMailLanguage(settings: unknown): MailLang {
  return asRecord(settings).mailLanguage === 'en' ? 'en' : 'es';
}

export function effectiveMailTemplates(settings: unknown, lang: MailLang = 'es'): Record<MailTemplateKey, MailTemplate> {
  const defaults = lang === 'en' ? ENGLISH : SPANISH;
  const bucket = templateBucket(settings, lang);
  const out = { ...defaults };
  for (const key of MAIL_TEMPLATE_KEYS) {
    const row = asRecord(bucket[key]);
    const subject = typeof row.subject === 'string' ? row.subject.trim() : '';
    const body = typeof row.body === 'string' ? row.body.trim() : '';
    if (subject && body) out[key] = { subject, body };
  }
  return out;
}

export function renderMailTemplate(
  settings: unknown,
  key: MailTemplateKey,
  vars: Record<string, string>,
  lang: MailLang = 'es',
): { subject: string; text: string; html: string } {
  const template = effectiveMailTemplates(settings, lang)[key];
  const subject = fill(template.subject, vars).slice(0, 200);
  const text = fill(template.body, vars).trim();
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1b1b21">${escapeHtml(text)
    .replace(/\n/g, '<br>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</div>`;
  return { subject, text, html };
}

function templateBucket(settings: unknown, lang: MailLang): Record<string, unknown> {
  const stored = asRecord(asRecord(settings).emailTemplates);
  if (stored.es || stored.en) return asRecord(stored[lang]);
  return lang === 'es' ? stored : {};
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, name: string) => vars[name] ?? '');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}
