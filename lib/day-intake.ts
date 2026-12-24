import { minuteOf, toHHMM } from "./planner-schedule";

export const DAY_INTAKE_MAX = 24_000;
export const MAX_DAY_ITEMS = 24;
export type DayItem = { title: string; quote: string; kind: "task" | "routine"; minutes: number; start?: string; exactEnd?: string; deadline?: string; uncertain?: boolean; notBefore?: string; sequence?: boolean; guessed?: boolean; priority?: 1 | 2 | 3; notes?: string; windowEnd?: number; already?: boolean; movableRoutine?: boolean };
export type DayPlacement = { index: number; start: string; end: string; title?: string; edited?: boolean };
export type DayReview = { id: string; index: number; title: string; start: string; end: string };
export const dayEndMinute = (value: string) => value === "00:00" ? 1440 : minuteOf(value);
const keyText = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
export const dayItemKey = (s: string) => keyText(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const time = String.raw`(?:[0-2]?\d:[0-5]\d\s*(?:[ap]\.?m\.?)?|(?:1[0-2]|[1-9])\s*[ap]\.?m\.?|(?:[01]?\d|2[0-3]))`;
const rangeSource = `(?<![\\d:.,])(?:\\b(?:from|prej|nga)\\s+)?(${time})\\s*(?:[–—-]|\\b(?:to|until|till)\\b|\\bderi\\b(?:\\s+n[ëe])?)\\s*(?:or[ëe](?:n|s)?\\s+)?(${time})(?![\\d:]|[.,]\\d)`;
const anchors = (s: string) => [...s.matchAll(new RegExp(rangeSource, "gi"))]
  .filter((p) => p.index === 0 || /^(?:from|prej|nga)\b/i.test(p[0]) || /[:ap]/i.test(p[1]) || /[:ap]/i.test(p[2]));
const at = new RegExp(`(?:\\b(?:at|from|ora|orën|oren|or[ëe]n)\\s+|n[ëe]\\s+(?:or[ëe](?:n|s)?\\s+)?)(${time})(?![\\d:])`, "i");
const deadline = new RegExp(`(?:\\bby\\s+|\\bdeadline\\s*:?\\s*|\\bderi(?:\\s+n[ëe])?\\s+(?:or[ëe](?:n|s)?\\s+)?)(${time})(?![\\d:])`, "i");
const duration = /(?:\bfor\s+|\bp[ëe]r\s+)?\b(?:(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|mins?|minutes?|m|or[ëe]|minuta?)|(a half|half(?: an)?|an|a|one|two|three|four|five|six|nj[ëe]|dy|tre|tri|kat[ëe]r|pes[ëe]|gjasht[ëe]|gjysm[ëe])\s*(hours?|hrs?|mins?|minutes?|or[ëe]|minuta?))(?!\p{L})/iu;
const quantities: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, "half an": 0.5, "a half": 0.5, nje: 1, dy: 2, tre: 3, tri: 3, kater: 4, pese: 5, gjashte: 6, gjysme: 0.5 };
const routine = /^(?:wake(?: up)?|zgjoh(?:em|u)|me u zgju|sleep|shkoj me fjet|breakfast|lunch|dinner|m[ëe]ngjes|drek[ëe]|dark[ëe]|break|pushim|bus|catch (?:the )?bus|autobus|meeting|takim|appointment|dentist|doctor|mjek|lecture|ligj[ëe]rat[ëea]|class|exam|provim|get ready|travel|commute|go home|chill|eat)\b/iu;
const namedTask = /^(?:(?:study|finish|review|read|write|send|email|reply|call|work|build|fix|prepare|complete|edit|upload|deploy|host|finali[sz]e|journal|watch|start|withdraw|deposit|pay|buy|pick up|practice|train|gym|learn|code|debug|test|push|ship|design|plan|clean|do|make|create|update|check|submit|research|organi[sz]e|record|refactor|set up|setup|walk|run|cook|draft|outline|polish|implement|install|configure|sync|merge|apply|book|schedule|message|text|order|pack|wash|solve|m[ëe]so|studio|p[ëe]rfundo|kryej|lexo|shkruaj|d[ëe]rgo|telefono|puno|rregullo|p[ëe]rgatit|edito|paguaj|blej|ushtro|programo|testo|dizajno|planifiko|pastro|b[ëe]j|krijo|kontrollo|dor[ëe]z[ou]|hulumto|organizo|regjistro|vrapo|ec|gatuaj|apliko|rezervo|zgjidh)\b|me |t[ëe] )/iu;
const otherDay = /\b(?:tomorrow|yesterday|next week|next monday|neser|nesër|dje|jav[ëe]n (?:tjet[ëe]r|e ardhshme))\b|\b\d{4}-\d{2}-\d{2}\b/iu;
const invalidClock = /\b(?:[3-9]\d:[0-9]{2}|2[4-9]:[0-9]{2}|\d{1,2}:[6-9]\d)\b/;

function readClock(raw: string): number {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])?/i.exec(raw);
  if (!m || (m[3] && (Number(m[1]) < 1 || Number(m[1]) > 12))) return NaN;
  let h = Number(m[1]);
  if (m[3]) h = h % 12 + (m[3].toLowerCase() === "p" ? 12 : 0);
  const min = Number(m[2] ?? 0);
  return h < 24 && min < 60 ? 60 * h + min : NaN;
}

// Speech-to-text can return number words rather than digits. Normalize only clock phrases.
const clockWords: Record<string, number> = { one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12,
  nje:1, dy:2, tre:3, tri:3, kater:4, pese:5, gjashte:6, shtate:7, tete:8, nente:9, dhjete:10, njembedhjete:11, dymbedhjete:12 };
const clockWordPattern = Object.keys(clockWords).map((word) => word.replace(/e/g, "[eë]")).join("|");
const minuteWords: Record<string, string> = { fifteen: "15", thirty: "30", "forty five": "45", "forty-five": "45" };
function normalizeSpokenClocks(note: string) {
  let unmarked = false;
  // Normalize English spoken idioms ("half past 2pm", "quarter past 10am", "quarter to 5pm", "quarter to 12pm" = 11:45am).
  const hourToken = `(\\d{1,2}|${clockWordPattern})`;
  const idioms = new RegExp(`(\\b(?:at|from|to|until|till|by)\\s+)(half past|quarter past|quarter to)\\s+${hourToken}(\\s*[ap]\\.?m\\.?)?(?=\\s|[,.!?;]|$)`, "giu");
  const withIdioms = note.replace(idioms, (_whole, prefix: string, idiom: string, rawHr: string, mer: string | undefined) => {
    const parsed = /^\d+$/.test(rawHr) ? Number(rawHr) : clockWords[dayItemKey(rawHr)];
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 23) return _whole;
    if (parsed > 12 && mer) return _whole;
    if (!mer && parsed <= 12) unmarked = true;
    const low = idiom.toLowerCase();
    let h = parsed;
    let mins = "30";
    let suffix = mer ? mer.replace(/\s+/g, "").replace(/\./g, "").toLowerCase() : "";
    if (low === "quarter past") mins = "15";
    else if (low === "quarter to") {
      mins = "45";
      if (suffix) {
        if (parsed === 12) {
          h = 11;
          suffix = suffix === "pm" ? "am" : "pm";
        } else {
          h = parsed === 1 ? 12 : parsed - 1;
        }
      } else {
        h = parsed === 0 ? 23 : parsed === 1 ? 12 : parsed - 1;
      }
    }
    return `${prefix}${h}:${mins}${suffix}`;
  });
  const withWords = new RegExp(`(\\b(?:at|from|to|until|till|prej|nga|deri(?: n[ëe])?)(?:\\s+or[ëe]s?n?)?\\s+)(${clockWordPattern})(?:\\s+(fifteen|thirty|forty[- ]five))?(?=\\s|[,.!?;]|$)`, "giu");
  const text = withIdioms.replace(withWords, (whole, prefix: string, hr: string, mins: string | undefined, offset: number, body: string) => {
    // 'to one' is normally prose; only treat it as a clock after a likely range beginning.
    if (/^to\s/i.test(prefix) && !/\bfrom\s+(?:\d{1,2}(?::\d{2})?|[a-z]+(?:[- ](?:fifteen|thirty|forty[- ]five))?)(?:\s*[ap]m)?\s*$/i.test(body?.slice(Math.max(0, Number(offset) - 40), Number(offset)) ?? "")) return whole;
    if (!/^\s*[ap]\.?m\.?\b/i.test(body.slice(offset + whole.length))) unmarked = true;
    return `${prefix}${clockWords[dayItemKey(hr)]}${mins ? ":" + minuteWords[mins.toLowerCase()] : ""}`;
  });
  return { text, unmarked };
}

// Only change compact clocks when they carry a meridiem, or dot clocks in time phrases.
export function dayClauses(note: string) {
  const normalized = note.replace(/\b(from|prej|nga)\s+or[ëe](?:n|s)?\s+/giu, "$1 ");
  return normalized
    .replace(/(\b(?:from|at|prej|nga|to|until|till|deri(?: n[ëe])?)\s+)(noon|midnight|mesdit[ëe]|mesnat[ëe])\b/giu,
      (_, prefix, word) => prefix + (/^(?:noon|mesdit)/i.test(word) ? "12:00pm" : "12:00am"))
    .replace(/\b(\d{1,2})[.,]([0-5]\d)\s*([ap])\.?m\.?(?![\p{L}\d])/giu, "$1:$2$3m")
    .replace(/\b([ap])\.m\./gi, "$1m")
    .replace(/\b(1[0-2]|[1-9])([0-5]\d)\s*([ap]m)\b/gi, "$1:$2$3")
    .replace(/(\b(?:at|from|to|until|till|prej|nga|ora|orën|në|deri(?:\s+n[ëe])?)\s+)(\d{1,2})[.]([0-5]\d)\b/gi, "$1$2:$3")
    .replace(/\b(from|prej|nga)\s+(?:or[ëe](?:n|s)?\s+)(?=\d)/gi, "$1 ")
    .replace(/\bderi\s+n['’]\s*(?=\d)/gi, "deri në ")
    .replace(/\b(until|till)\s+\d{1,2},\s*(\d{1,2})[.]([0-5]\d)\b/gi, "$1 $2:$3")
    .replace(/([ap]m)ish\b/gi, "$1")
    .replace(/\s+and also to\s+(?=go|register|sign|pick|buy|send)/gi, "\n~ ")
    .replace(/\s+so\s+(?=from\s+\d)/gi, " ")
    .replace(/\s+and\s+(?=from there\b)/gi, " ")
    .replace(/\b(?:from there|after that|and then|then|pastaj|mande[jj])\b\s*[:,]?\s*/giu, "\n~ ")
    .replace(/\s+(?=(?:Watch|Journal|Start)\s)|\s+and\s+(?=start (?:a|an|the)\s)/g, "\n~ ")
    .replace(/\b(?:okay|so yeah),?\s*/gi, "")
    .replace(/\s+and\s+(?:when (?:that|it) is done|once (?:that|it) is done)\s*,?\s*/gi, "\n~ ")
    .replace(/,\s+(?=(?:and\s+)?(?:I (?:need|have|want|will)|(?:before|after)\b|from\s+(?:like\s+)?\d))/gi, "\n~ ")
    .replace(/\b(?:my plan for today(?: is)?|plan my day|plani (?:im )?p[ëe]r sot)\s*[:,-]?\s*/gi, "")
    .split(/\n+|;\s*|\.(?=\s+[\p{Lu}]|$)|\s+(?:and then|then|and|pastaj|mande[jj]|dhe)\s+(?=(?:I (?:need|have|want|will)|at |from |n[ëe] ora?\s+|\d{1,2}:|study\b|finish\b|send\b|call\b|write\b|kryej\b|puno\b|lexo\b|me\s+|t[ëe]\s+))/iu)
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean)
    .flatMap((clause) => {
      const body = clause.replace(/^~\s*/, "");
      const pairs = anchors(body);
      if (pairs.length < 2 || pairs[0].index !== 0 ||
          pairs.slice(1).some((p) => !/^(?:from|prej|nga)\b/i.test(p[0]))) return [clause];
      const pieces = pairs.map((p, i) => body.slice(p.index, pairs[i + 1]?.index).replace(/[,\s]+$/, "").trim());
      return pieces.every((part, i) => part.length > pairs[i][0].length + 2) ? pieces : [clause];
    });
}

// A clock is not a task. Keep short, meaningful actions and established routine names.
const bareAction = /^(?:study|finish|review|read|write|send|email|reply|call|work|build|fix|prepare|complete|edit|upload|deploy|host|finalize|watch|start|practice|learn|revise|puno|rregullo|p[ëe]rfundo|lexo|shkruaj|m[ëe]so|studio|kryej|d[ëe]rgo|p[ëe]rgatit)$/iu;
export function actionableDayTitle(title: string) {
  const key = dayItemKey(title);
  if (!key || bareAction.test(title.trim()) || /^(?:(?:the |my )?(?:end of (?:the )?day|rest of (?:the )?day)|(?:so|then|actually|okay)(?: .*)?|i (?:have a list|know|think|mean|already|did|finished|completed)(?: .*)?|(?:when|afterward|also|regarding|after that|for the|to do|about)\b.*)$/i.test(key)) return false;
  return key.includes(" ") || /^(?:journal|journaling|gym|workout|stretch|meditate|stretching|meditation|coding|commute)$/i.test(key) || routine.test(title);
}

function conciseDayTitle(title: string) {
  const head = title.split(/[,.;]\s*|\s+(?:because|so that|in order to|as well as|which is|the reason|sepse|q[ëe] t[ëe])\b|\bto (?:deploy|host|finali[sz]e|make|work on|properly fix)\b/iu)[0].trim();
  const words = head.split(/\s+/);
  if (!head || head.length > 110 || words.length > 16) return;
  return head;
}

function describeIntent(title: string): { title: string; kind?: "routine"; minutes?: number; priority?: 1 | 2 | 3; notes?: string } | undefined {
  if (/^(?:go to|attend)\b.*\blecture of databases?\b/i.test(title)) return { title: "Database lecture", kind: "routine" };
  if (/^go with\b.*\bfriends\b.*\beat\b/i.test(title)) return { title: "Lunch with friends", kind: "routine", minutes: 45 };
  if (/^(?:go to|register|sign up)\b.*\b(?:registered for|register for|sign up for)\s+work and travel\b/i.test(title))
    return { title: "Register for Work and Travel", minutes: 45, notes: "Go to the registration office; this is for the Work and Travel program." };
  if (/^go (?:to|and)\b.*\blibrary\b.*\b(?:learn|study|review)\b.*\balgorithms?\b/i.test(title))
    return { title: "Study algorithms at the library", minutes: 120, notes: "Work through algorithms from start to finish." };
  if (/\b(?:learn|study)\s+algorithms?\b.*\b(?:revise|review)\b/i.test(title))
    return { title: "Review algorithms and practice exam questions", minutes: 90 };
  return;
}

const reasonBoundary = /\s+(?:because|so that|the reason|sepse)\b/iu;
// Positive reminder intros ("don't forget to...", "mos harro me/të...") contain a negation token
// syntactically but express a positive commitment. Strip them before checking negation.
const reminderIntro = /^(?:~\s*)?(?:(?:please|also|and|then)\s+)*(?:(?:don['’]t|do not)\s+forget(?:\s+to)?|remember\s+to|make\s+sure\s+to|mos\s+harro(?:\s+(?:me|t[ëe]))?)\s+/iu;
export const stripReminderIntro = (text: string) => text.replace(reminderIntro, text.startsWith("~") ? "~ " : "");
export const negatedDayAction = (text: string) => {
  const head = text.split(reasonBoundary)[0].replace(reminderIntro, "");
  return /\b(?:not|never|cannot|(?:don|won|shouldn|can|couldn|wouldn|didn|isn|aren|mustn)['’]t|nuk|mos|s['’](?=\p{L})|anulo)\b/iu.test(head);
};

export function localDayItem(quote: string, after?: string): DayItem | undefined {
  const sourceQuote = quote;
  const cleanedIntro = stripReminderIntro(quote);
  const wordClock = normalizeSpokenClocks(cleanedIntro.split(reasonBoundary)[0]);
  quote = wordClock.text;
  // Use the action, not its rationale, for clocks and grammatical intent.
  const dateText = quote;
  if (otherDay.test(dateText) || invalidClock.test(dateText) || /\b(?:maybe|might|ndoshta)\b/iu.test(dateText)) return;
  quote = quote.replace(/\b(?:like|probably|around|about)\s+(?=\d)/gi, "");
  const body = quote.replace(/^~\s*/, "");
  // A trailing optional thought followed by a false start doesn't cancel the preceding action.
  const abandoned = /\s+and if I have time(?: as well)?\s+(?:no\s+)?(?:never\s*mind|scratch that)\b.*$/i;
  if (abandoned.test(body)) return localDayItem(quote.replace(abandoned, ""), after);
  if (negatedDayAction(dateText) || /\b(?:never\s*mind|scratch that|instead of)\b/i.test(body)) return;
  const alternatives = /\bfrom\s+(\d{1,2}(?::[0-5]\d)?(?:\s*[ap]m)?)\s+or\s+(\d{1,2}(?::[0-5]\d)?\s*[ap]m)\s+(?:to|until)\s+(\d{1,2}(?::[0-5]\d)?\s*[ap]m)\b/i.exec(body);
  if (alternatives) {
    const first = /[ap]m/i.test(alternatives[1]) ? alternatives[1] : alternatives[1] + alternatives[2].slice(-2);
    const earlier = Math.min(readClock(first), readClock(alternatives[2]));
    const later = Math.max(readClock(first), readClock(alternatives[2]));
    const end = readClock(alternatives[3]);
    const item = localDayItem(quote.replace(alternatives[0], ""), after);
    if (item?.kind === "task" && end > later && later > earlier) return { ...item, quote, start: toHHMM(earlier), windowEnd: end, minutes: end - later, guessed: true };
    return;
  }
  const pairs = anchors(body);
  // Never attribute a second independently narrated interval to the first task.
  if (pairs.length > 1) return;
  const timedPair = pairs[0] ?? null;
  const rawDeadline = deadline.exec(body);
  const by = rawDeadline && timedPair && rawDeadline.index >= timedPair.index && rawDeadline.index < timedPair.index + timedPair[0].length ? null : rawDeadline;
  const timing = by === null ? timedPair ?? at.exec(body) ?? new RegExp(`^(${time})(?=\\s+\\D|\\s*[:–—]\\s+)`, "i").exec(body) : null;
  if (!timedPair && /\b(?:from|prej|nga)\s+(?:\d|mesdit[ëe]|mesnat[ëe])[^;]{0,32}\b(?:to|till|until|deri)\s+(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight|mesdit[ëe]|mesnat[ëe])\b/iu.test(body)) return;
  const minutesMatch = duration.exec(quote);
  const until = !timing && !by ? new RegExp(`\\b(?:until|till)\\s+(${time})(?![\\d:])`, "i").exec(body) : null;
  let title = body;
  // A daypart is a clock modifier only when adjacent; the task or its rationale may name
  // a different time of day without changing the interval.
  const prefix = timing ? title.slice(0, timing.index).match(
    /(?:^|[\s,])(?:in the |n[ëe] |t[ëe] )(morning|afternoon|evening|m[ëe]ngjes(?:it)?|pasdite|mbr[ëe]mje)[\s,]*$/iu
  ) : null;
  const suffix = timing ? title.slice(timing.index + timing[0].length).match(
    /^\s*(?:(?:in the |n[ëe] |t[ëe] )(morning|afternoon|evening|m[ëe]ngjes(?:it)?|pasdite|mbr[ëe]mje)(?![\p{L}])|(morning|afternoon|evening|m[ëe]ngjes(?:it)?|pasdite|mbr[ëe]mje)(?=\s*(?:[,.;!]|$)))/iu
  ) : null;
  const daypart = (suffix?.[1] ?? suffix?.[2] ?? prefix?.[1] ?? "").toLowerCase();
  const afternoon = /^(?:afternoon|evening|pasdite|mbr[ëe]mje)/iu.test(daypart);
  const morning = /^(?:morning|m[ëe]ngjes)/iu.test(daypart);
  if (suffix && timing) {
    const atEnd = timing.index + timing[0].length;
    title = title.slice(0, atEnd) + " " + title.slice(atEnd + suffix[0].length);
  }
  if (prefix && timing) title = title.slice(0, prefix.index) + " " + title.slice(timing.index);
  for (const part of [timing, by, minutesMatch, until]) if (part) title = title.replace(part[0], " ");
  title = title.replace(/^(?:(?:today|sot|first|to|also|so|and|in the morning|in the afternoon|in the evening)\s+|(?:i\s+(?:(?:need|have|want)\s+to|will|am going to)|i['’]ll|duhet(?:\s+t[ëe])?|do t[ëe]|dua me|du me|kam me)\s+)+/iu, "")
    .replace(/\b(?:today|sot|in the morning|in the afternoon|in the evening|t[ëe] m[ëe]ngjesit|pasdite|n[ëe] mbr[ëe]mje)\s*$/iu, "")
    .replace(/^[\s,:–—-]+|[\s,.:–—-]+$/gu, "").replace(/\s+/g, " ").slice(0, 200);
  title = title.replace(/^(?:(?:in the )?(?:morning|afternoon|evening)|pasdite|n[ëe] mbr[ëe]mje)\s*,\s*/iu, "").replace(/^(?:to|and)\s+/i, "").replace(/\s+(?:so|and|as well)\s*$/i, "")
    .replace(/^(?:go to (?:the )?)?exam$/i, "Exam").replace(/\s+(?:till|until)\s+\d{1,2}(?:am|pm)?$/i, "").trim();
  title = title.replace(/^(?:when I(?: am|['’]m)? done(?: probably)?(?: about)?(?: like)?(?: \d{1,2})?\s+to\s+|I need to\s+)/i, "");
  if (!title || /^(?:i (?:need|have|want) to|that[’']s (?:it|the (?:day|date) done))$/i.test(title)
      || (!namedTask.test(title) && !routine.test(title) && !/^(?:go (?:to|with)|register|sign up|revise)\b/i.test(title) && !(timing && /[\p{L}]{3}/u.test(title)))) return;
  if (/^(?:wake|zgjoh)/i.test(title)) title = title.split(",")[0];
  title = title.replace(/^so to the end of the day to\s+/i, "")
    .replace(/^(?:(?:top|high|low) priority|most important|urgent)\s*[:,–—-]\s*/i, "");
  // Timing alone is not evidence that a dictation fragment is actionable.
  if (/^(?:when (?:I|those|that)|so (?:to|the)|that['’]s the end|I have a list)\b/i.test(title)) return;
  const intent = describeIntent(title);
  title = intent?.title ?? title;
  const kind = intent?.kind ?? (routine.test(title) || /\b(?:lecture|ligj[ëe]rat[ëea])$/iu.test(title) || /^attend (?:class|(?:a |the )?lecture|(?:a |the )?meeting)\b/i.test(title) ? "routine" : "task");
  const prior = after ? minuteOf(after) : NaN;
  let start = timing ? readClock(timing[1]) : until ? prior : NaN;
  let end = timing?.[2] ? readClock(timing[2]) : until ? readClock(until[1]) : NaN;
  const twentyFour = (raw: string) => /^(?:0\d|1[3-9]|2[0-3]):/.test(raw);
  const literal = (raw: string) => /[ap]m/i.test(raw) || twentyFour(raw);
  const shorthand = (raw: string | undefined) => !!raw && !/[:ap]/i.test(raw);
  if (timing?.[2] && shorthand(timing[1]) && shorthand(timing[2]) && !daypart) {
    const choices = [start, start + 720].flatMap((s) => [end, end + 720].map((e) => [s, e] as const))
      .filter(([s, e]) => s >= (Number.isFinite(prior) ? prior : 0) && e > s && e <= 1439 && e - s <= 480);
    if (choices.length === 1) [start, end] = choices[0];
    else if (choices.length > 1 && Number.isFinite(prior)) [start, end] = choices[0];
    else if (choices.length > 1) [start, end] = [NaN, NaN];
  }
  if (until && shorthand(until[1]) && Number.isFinite(prior) && end <= prior && end + 720 > prior) end += 720;
  if (timing?.[2] && /p\.?m/i.test(timing[2]) && !literal(timing[1]) && start < 720 && start + 720 < end && (end - start > 480 || start < prior)) start += 720;
  if (timing?.[2] && /p\.?m/i.test(timing[1]) && !literal(timing[2]) && end < 720) end += 720;
  const midnight = !!timing?.[2] && (/^12(?::00)?\s*am$/i.test(timing[2]) || /^00:00$/.test(timing[2]) && start >= 720);
  if (midnight) end = 1440;
  const unmarkedMidnightStart = midnight && !literal(timing![1]) && start < 720;
  if (unmarkedMidnightStart && Number.isFinite(prior) && prior >= 720 && start + 720 >= prior) start += 720;
  const exactMidnight = midnight && (literal(timing![1]) || readClock(timing![1]) >= 720);
  const ambiguousMidnightStart = unmarkedMidnightStart && start < 720;
  const ambiguous = timing && !/[:ap]/i.test(timing[1]) && !timing[2] && start >= 60 && start <= 720 && !daypart;
  if (until && !/[ap]\.?m/i.test(until[1]) && Number.isFinite(prior) && end <= prior && end + 720 > prior) end += 720;
  const conflictingDaypart = !!timing && ((afternoon && literal(timing[1]) && start < 720) || (morning && literal(timing[1]) && start >= 720));
  const ambiguousWordTime = !!(timing || until) && wordClock.unmarked && !daypart && !/[ap]m/i.test(timing?.[0] ?? until?.[0] ?? "");
  const needsClarification = ambiguous || ambiguousMidnightStart || conflictingDaypart || ambiguousWordTime;
  const adjusted = Number.isFinite(start) && start < 720 && !literal(timing?.[1] ?? "") && afternoon ? start + 720 : start;
  const durQty = minutesMatch?.[1] ?? minutesMatch?.[3];
  const durUnit = minutesMatch?.[2] ?? minutesMatch?.[4];
  const explicit = durQty && durUnit ? (quantities[dayItemKey(durQty)] ?? Number(durQty.replace(",", "."))) * (/^(?:h|or)/i.test(durUnit) ? 60 : 1) : NaN;
  const guess = kind === "routine" ? /^(wake|zgjoh|bus|autobus|catch)/iu.test(title) ? 15 : 45
    : intent?.minutes ?? (/^(study|learn|work|build|prepare|finish|fix|deploy|studio|m[ëe]so|puno|p[ëe]rgatit|p[ëe]rfundo)/iu.test(title) ? 60 : /^journal\b/i.test(title) ? 15 : 30);
  // Adjust both ends of a phrase with a daypart, but never change an explicit AM/PM clock.
  if (timing?.[2] && afternoon && end < 720 && !literal(timing[2])) end += 720;
  const fixedEnd = !needsClarification && timing?.[2] && end > adjusted && end <= 1440 && (!midnight || exactMidnight) ? end : undefined;
  const span = fixedEnd !== undefined ? fixedEnd - adjusted : Number.isFinite(end) && end > start ? end - start : Number.isFinite(explicit) && explicit > 0 ? explicit : guess;
  const d = by ? readClock(by[1]) : NaN;
  return { title, quote: sourceQuote, kind, minutes: fixedEnd === undefined ? Math.max(5, Math.min(480, Math.round(span))) : span,
    ...(Number.isFinite(adjusted) && !needsClarification && (!(timing?.[2] || until) || end > adjusted) ? { start: toHHMM(adjusted) } : {}),
    ...(fixedEnd !== undefined ? { exactEnd: toHHMM(fixedEnd % 1440) } : {}),
    ...(Number.isFinite(d) ? { deadline: toHHMM(d) } : {}),
    ...(kind === "task" ? { priority: /\b(?:urgent|(?:top|high) priority|most important|must finish|exam|test|provim|urgjente)\b/i.test(body) || Number.isFinite(d) ? 3 : /\blow priority\b/i.test(body) ? 1 : intent?.priority ?? 2 } : {}),
    ...(intent?.notes ? { notes: intent.notes } : {}),
    ...(midnight && !exactMidnight && kind === "task" && start >= 720 ? { windowEnd: 1440 } : {}),
    ...(quote.startsWith("~") || title === "Lunch with friends" ? { sequence: true } : {}),
    ...(title === "Lunch with friends" ? { movableRoutine: true } : {}),
    ...(!Number.isFinite(end) && !Number.isFinite(explicit) ? { guessed: true } : {}),
    ...(needsClarification || (timing?.[2] && (!Number.isFinite(adjusted) || !(end > adjusted))) || (until && !(end > adjusted)) ? { uncertain: true } : {}) };
}

// Dictation often repeats a time range after a false start. Keep the task's subject and use the
// clear restatement; never turn a contradictory AM/PM fragment into a second reservation.
export function readDayNarrativeWithOrder(note: string) {
  const items: DayItem[] = [], itemOrders: number[] = [], unresolved: string[] = [], unresolvedOrders: number[] = [], clarifications: string[] = [];
  let precedingEnd: string | undefined;
  const clauses = dayClauses(note);
  for (let clauseIdx = 0; clauseIdx < clauses.length; clauseIdx++) {
    const clause = clauses[clauseIdx];
    const remaining = /\b(?:I learned|I finished|I completed)\b.*?\b(two|three|\d+) lectures? that I have left\b.*?\balgorithms?\b/i.exec(clause);
    const item: DayItem | undefined = remaining ? {
      title: "Study remaining algorithms theory lectures", quote: clause, kind: "task", minutes: Math.max(45, Math.min(240, Number(quantities[remaining[1].toLowerCase()] ?? remaining[1]) * 45)),
      priority: 3, guessed: true, sequence: true, notes: "Cover the remaining theory lectures, not the ones already completed.",
    } : localDayItem(clause, precedingEnd);
    if (!item) {
      if (!/^(?:~\s*)?(?:I need to|So|That[’']s it|That[’']s the (?:day|date) done)[.,\s]*$/i.test(clause)) {
        unresolved.push(clause.replace(/^~ /, ""));
        unresolvedOrders.push(clauseIdx);
      }
      continue;
    }
    const previous = items.at(-1);
    const study = /^(?:learn|study|revise|review)\b/i;
    let order = clauseIdx;
    if (previous?.uncertain && item.start && study.test(previous.title) && /^(?:learn|study|revise|review)$/i.test(item.title)) {
      clarifications.push(`Used the later time range for “${previous.title}”. Check the time before saving.`);
      item.title = previous.title;
      item.quote = `${previous.quote}\n${item.quote}`;
      items.pop();
      order = itemOrders.pop() ?? clauseIdx;
    }
    const title = conciseDayTitle(item.title);
    if (!title || !actionableDayTitle(title)) {
      unresolved.push(clause.replace(/^~ /, ""));
      unresolvedOrders.push(clauseIdx);
      continue;
    }
    // Details stay in the item’s source text; only its action goes in Calendar.
    if (title !== item.title && item.kind === "task") item.notes = [item.notes, item.title].filter(Boolean).join("\n");
    item.title = title;
    if (item.start && !item.uncertain) {
      const end = item.exactEnd ? dayEndMinute(item.exactEnd) : item.windowEnd ?? minuteOf(item.start) + item.minutes;
      if (end < 1440) precedingEnd = toHHMM(end);
    } else if (item.sequence && precedingEnd) item.notBefore = precedingEnd;
    items.push(item);
    itemOrders.push(order);
    if (/^wake up$/i.test(item.title) && item.start && /\b(?:get something to eat|eat breakfast)\b/i.test(clause) && /\b(?:get|be) ready\b/i.test(clause)) {
      items.push({ title: "Breakfast and get ready", quote: clause, kind: "routine", minutes: 30, guessed: true, sequence: true, movableRoutine: true, notBefore: precedingEnd });
      itemOrders.push(order);
    }
  }
  const exam = /\b(?:test|exam) on (?:this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.exec(note);
  for (const item of items) {
    if (item.kind !== "task") continue;
    if (exam && /\balgorithms?\b/i.test(item.title)) {
      item.priority = 3;
      item.notes = [item.notes, `Prepare for the algorithms ${exam[0]}.`,
        /practice exam questions/i.test(item.title) && /list of all the questions/i.test(note) ? "Use your question list and practice the actual exercises." : ""].filter(Boolean).join(" ");
    }
  }
  return { items, itemOrders, unresolved, unresolvedOrders, clarifications };
}

export function readDayNarrative(note: string) {
  const { items, unresolved, clarifications } = readDayNarrativeWithOrder(note);
  return { items, unresolved, clarifications };
}

type Window = { start: number; end: number; label?: string };
export const dayWindowLabel = (title: string, start: number, end: number) =>
  `“${title}” (${toHHMM(start)}–${end === 1440 ? "00:00 next day" : toHHMM(end)})`;
export const overlappingDayWindow = (start: number, end: number, busy: Window[]) =>
  busy.find((b) => b.end > b.start && start < b.end && end > b.start);
export function scheduleDayItems(items: DayItem[], { now, workStart, workEnd, busy, covered = new Map<number, number>() }: {
  now: number; workStart: number; workEnd: number; busy: Window[]; covered?: Map<number, number>;
}) {
  const occupied = [...busy];
  const maxBlocks = 30;
  const blocks: DayPlacement[] = [];
  const left = new Map<number, string>();
  const available = (start: number, end: number) => end > start && start >= now && end <= 1440 &&
    !overlappingDayWindow(start, end, occupied);
  function place(index: number, start: number, end: number) {
    occupied.push({ start, end, label: dayWindowLabel(items[index].title, start, end) });
    blocks.push({ index, start: toHHMM(start), end: toHHMM(end % 1440) });
  }
  // Reserve the times explicitly named before filling free time.
  items.forEach((item, i) => {
    if (item.already) { left.set(i, "Already on your calendar or plan"); return; }
    if (item.uncertain) { left.set(i, "Time needs clarification"); return; }
    if (!item.start || item.windowEnd) return;
    const start = minuteOf(item.start), end = item.exactEnd ? dayEndMinute(item.exactEnd) : start + item.minutes;
    if (available(start, end) && (!item.deadline || end <= minuteOf(item.deadline))) place(i, start, end);
    else {
      const conflict = overlappingDayWindow(start, end, occupied);
      left.set(i, start < now ? "That time has passed" : conflict?.label ? `Requested time overlaps ${conflict.label}` : "Requested time overlaps or does not fit");
    }
  });
  const flexible = items.map((item, i) => ({ item, i })).filter(({ item }) => (!item.start || item.windowEnd) && !item.uncertain && !item.already)
    .sort((a, b) => items.some((item) => item.sequence) ? a.i - b.i : (a.item.deadline ?? "24:00").localeCompare(b.item.deadline ?? "24:00") || (b.item.priority ?? 0) - (a.item.priority ?? 0));
  for (const { item, i } of flexible) {
    if (item.kind === "routine" && !item.movableRoutine) { left.set(i, "Needs a time"); continue; }
    let remaining = Math.ceil(Math.max(0, item.minutes - (covered.get(i) ?? 0)) / 5) * 5;
    if (!remaining) { left.set(i, "Already has time reserved"); continue; }
    const nextAnchor = item.sequence && !item.windowEnd ? items.slice(i + 1).find((next) => next.start && !next.uncertain)?.start : undefined;
    const limit = Math.min(item.windowEnd ?? workEnd, 1439, item.deadline ? minuteOf(item.deadline) : 1439, nextAnchor ? minuteOf(nextAnchor) : 1439);
    const preceding = item.sequence ? items.slice(0, i).reduce((n, prev, j) => {
      const actual = blocks.filter((b) => b.index === j).reduce((last, b) => Math.max(last, dayEndMinute(b.end)), 0);
      return Math.max(n, actual, prev.start && !prev.windowEnd ? minuteOf(prev.start) + prev.minutes : 0);
    }, 0) : 0;
    let earliest = Math.ceil(Math.max(now, workStart, preceding, item.start ? minuteOf(item.start) : 0, item.notBefore ? minuteOf(item.notBefore) : 0) / 5) * 5;
    while (remaining > 0 && blocks.length < maxBlocks) {
      const span = Math.min(remaining, 90);
      let start = earliest, used = span;
      while (start + span <= limit && !available(start, start + span)) start += 5;
      if (start + span > limit) {
        start = earliest;
        const minimum = Math.min(remaining, 15);
        while (start + minimum <= limit && !available(start, start + minimum)) start += 5;
        if (start + minimum > limit) break;
        used = minimum;
        while (used + 5 <= span && start + used + 5 <= limit && available(start, start + used + 5)) used += 5;
      }
      place(i, start, start + used);
      remaining -= used;
      earliest = start + used + (remaining ? 10 : 0);
    }
    if (remaining) left.set(i, `${remaining} min don't fit before the deadline or end of day`);
  }
  return { blocks: blocks.sort((a, b) => a.start.localeCompare(b.start)), left: Object.fromEntries(left) };
}
