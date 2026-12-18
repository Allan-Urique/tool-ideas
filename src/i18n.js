// Server-side text: error messages and notifications, in English and Brazilian Portuguese.
const MESSAGES = {
  en: {
    'err.title': 'Give the idea a title',
    'err.owner': 'Owner key required',
    'err.notFound': 'Not found',
    'err.repo': 'Use owner/repo or a github.com link',
    'err.link': 'Use a full web link starting with http:// or https://',
    'err.status': 'Unknown status',
    'err.empty': 'Write something first',
    'err.email': 'That email looks wrong',
    'err.phone': 'Use the full number with country code, like +5511999998888',
    'err.waKey': 'Add the CallMeBot key you got on WhatsApp',
    'err.contact': 'Add an email or a WhatsApp number',
    'err.server': 'Something went wrong',
    'err.spam': "That looked like spam, so it wasn't saved",
    'err.tooFast': 'That was very fast. Wait a moment and try again',
    'err.links': 'Too many links. Keep it to 3 or fewer',
    'err.captcha': 'Please complete the check below the form',
    'err.rate': "You've posted a lot in the last hour. Try again later",
    'err.voter': 'Could not record your vote',
    'n.commentSubject': 'New comment on "{title}"',
    'n.comment': '{author} commented on "{title}":\n\n{body}',
    'n.statusSubject': '"{title}" is now {status}',
    'n.status': '"{title}" moved from {from} to {to}.',
    'n.watchSubject': 'You\'re watching "{title}"',
    'n.watch': 'You\'ll hear about new comments and status changes on "{title}".',
    'n.stop': 'Stop watching',
    'unwatch.done': 'You stopped watching this idea.',
    'unwatch.none': 'You were already not watching this idea.',
    'unwatch.back': 'Back to the ideas',
    'status.Idea': 'Idea',
    'status.Planned': 'Planned',
    'status.In progress': 'In progress',
    'status.Testing': 'Testing',
    'status.Released': 'Released',
    "status.Won't build": "Won't build",
  },
  pt: {
    'err.title': 'Dê um título para a ideia',
    'err.owner': 'É preciso a chave do dono',
    'err.notFound': 'Não encontrado',
    'err.repo': 'Use dono/repositorio ou um link do github.com',
    'err.link': 'Use um link completo começando com http:// ou https://',
    'err.status': 'Status desconhecido',
    'err.empty': 'Escreva algo primeiro',
    'err.email': 'Esse e-mail parece errado',
    'err.phone': 'Use o número completo com o código do país, como +5511999998888',
    'err.waKey': 'Adicione a chave do CallMeBot que você recebeu no WhatsApp',
    'err.contact': 'Adicione um e-mail ou um número de WhatsApp',
    'err.server': 'Algo deu errado',
    'err.spam': 'Isso pareceu spam, então não foi salvo',
    'err.tooFast': 'Foi rápido demais. Espere um pouco e tente de novo',
    'err.links': 'Links demais. Use no máximo 3',
    'err.captcha': 'Complete a verificação abaixo do formulário',
    'err.rate': 'Você postou bastante na última hora. Tente mais tarde',
    'err.voter': 'Não foi possível registrar seu voto',
    'n.commentSubject': 'Novo comentário em "{title}"',
    'n.comment': '{author} comentou em "{title}":\n\n{body}',
    'n.statusSubject': '"{title}" agora está: {status}',
    'n.status': '"{title}" passou de {from} para {to}.',
    'n.watchSubject': 'Você está acompanhando "{title}"',
    'n.watch': 'Você vai receber os novos comentários e mudanças de status de "{title}".',
    'n.stop': 'Parar de acompanhar',
    'unwatch.done': 'Você parou de acompanhar esta ideia.',
    'unwatch.none': 'Você já não estava acompanhando esta ideia.',
    'unwatch.back': 'Voltar para as ideias',
    'status.Idea': 'Ideia',
    'status.Planned': 'Planejada',
    'status.In progress': 'Em andamento',
    'status.Testing': 'Em teste',
    'status.Released': 'Lançada',
    "status.Won't build": 'Não será feita',
  },
};

export function pickLang(value) {
  return String(value || '').toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

// Language from the page's x-lang header, else the browser's Accept-Language.
export function langOf(req) {
  return pickLang(req.headers.get('x-lang') || req.headers.get('accept-language'));
}

export function t(lang, key, vars = {}) {
  const s = MESSAGES[lang]?.[key] ?? MESSAGES.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}
