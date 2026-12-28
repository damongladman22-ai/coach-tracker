// Which two coach records at one program might be the same person.
//
// Used by the Dedup Coaches page. A pair is only ever SUGGESTED here: a person
// reads both records and decides. This file has no imports so the test suite
// can load it directly.
//
// 28 Dec 2026: the page missed Omaha's "Tim" and "Timothy Walters" (one email,
// one phone) and coaches stored twice with a nickname or suffix, such as
// Daniel Vieyra / Daniel "Dani" Vieyra. Three checks were added: the same
// personal email with the same surname, the same name once nicknames, titles
// and suffixes are removed, and a short form of the first name (Tim, Kim).

const lower = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

// Levenshtein distance for fuzzy matching
export function levenshtein(a, b) {
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev = Array.from({ length: a.length + 1 }, (_, j) => j)
  for (let i = 1; i <= b.length; i++) {
    const row = [i]
    for (let j = 1; j <= a.length; j++) {
      row[j] = b[i - 1] === a[j - 1]
        ? prev[j - 1]
        : Math.min(prev[j - 1], row[j - 1], prev[j]) + 1
    }
    prev = row
  }
  return prev[a.length]
}

const NICKNAMES = {
  'william': ['will', 'bill', 'billy', 'willy'],
  'robert': ['rob', 'bob', 'bobby', 'robbie'],
  'richard': ['rich', 'rick', 'dick', 'ricky'],
  'james': ['jim', 'jimmy', 'jamie'],
  'john': ['jack', 'johnny', 'jon'],
  'michael': ['mike', 'mikey', 'mick'],
  'david': ['dave', 'davey'],
  'joseph': ['joe', 'joey'],
  'thomas': ['tom', 'tommy'],
  'christopher': ['chris', 'topher'],
  'daniel': ['dan', 'danny'],
  'matthew': ['matt', 'matty'],
  'anthony': ['tony', 'ant'],
  'timothy': ['tim', 'timmy'],
  'steven': ['steve', 'stevie'],
  'stephen': ['steve', 'stevie'],
  'edward': ['ed', 'eddie', 'ted', 'teddy'],
  'charles': ['charlie', 'chuck'],
  'jennifer': ['jen', 'jenny'],
  'elizabeth': ['liz', 'beth', 'lizzy', 'betty'],
  'katherine': ['kate', 'katie', 'kathy', 'kat'],
  'catherine': ['kate', 'katie', 'cathy', 'cat'],
  'margaret': ['maggie', 'meg', 'peggy'],
  'patricia': ['pat', 'patty', 'trish'],
  'jessica': ['jess', 'jessie'],
  'ashley': ['ash'],
  'samantha': ['sam', 'sammy'],
  'amanda': ['mandy', 'amy'],
  'rebecca': ['becca', 'becky'],
  'christina': ['chris', 'tina', 'christy'],
  'christine': ['chris', 'tina', 'christy'],
}

export function areNicknames(name1, name2) {
  return Object.entries(NICKNAMES).some(([full, nicks]) => {
    const all = [full, ...nicks]
    return all.includes(name1) && all.includes(name2)
  })
}

// Tim / Timothy, Kim / Kimberly, Greg / Gregory: one name opens the other.
// Three letters at least, so "Al" does not match every "Al...".
export function isShortForm(name1, name2) {
  const [short, long] = name1.length <= name2.length ? [name1, name2] : [name2, name1]
  return short.length >= 3 && long.length > short.length && long.startsWith(short)
}

// The name without what a staff page may add to it: a quoted nickname, "Dr.",
// "Jr." or "II", and single-letter middle initials. The same list the data
// pipeline removes, so 'Daniel "Dani" Vieyra' and 'Daniel Vieyra' are equal.
export function plainName(coach) {
  return lower(`${coach.first_name ?? ''} ${coach.last_name ?? ''}`)
    .replace(/["\u201c\u201d][^"\u201c\u201d]*["\u201c\u201d]/g, ' ')
    .replace(/^\s*(dr|mr|mrs|ms|coach)\.?\s+/, '')
    .replace(/,?\s+(jr|sr|ii|iii|iv)\.?\s*$/, '')
    .replace(/\s[a-z]\.?(?=\s)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// A team mailbox (msoccer@, athletics@) is shared by a whole staff, so it says
// nothing about who a record is.
export function isTeamInbox(email) {
  const local = lower(email).split('@')[0]
  return /soccer|[wm]soc|(^|[._-])soc([._-]|$)|athletic|recruit|^(info|contact|help|admin|office|webmaster|tickets?|sports?)$/.test(local)
}

const lastWord = name => name.slice(name.lastIndexOf(' ') + 1)

function similarNames(first1, last1, first2, last2) {
  if (!first1 || !first2 || !last1 || !last2) return false

  // Last name must match or be very similar. Longer names allow more
  // distance (e.g., "Waldron" vs "Waldrum").
  const maxDistance = last1.length >= 6 || last2.length >= 6 ? 2 : 1
  if (last1 !== last2 && levenshtein(last1, last2) > maxDistance) return false

  return (
    // One is initial of other: "J" vs "John"
    (first1[0] === first2[0] && (first1.length === 1 || first2.length === 1)) ||
    // One contains a period: "J." vs "John"
    first1.replace('.', '') === first2[0] ||
    first2.replace('.', '') === first1[0] ||
    // Similar first names (1-2 char difference): "John" vs "Jon"
    levenshtein(first1, first2) <= 2 ||
    areNicknames(first1, first2) ||
    // Only with the surname spelled the same way
    (last1 === last2 && isShortForm(first1, first2))
  )
}

// null, or { type: 'exact' | 'fuzzy', reason } for two records at ONE program.
export function matchPair(a, b) {
  const first1 = lower(a.first_name), last1 = lower(a.last_name)
  const first2 = lower(b.first_name), last2 = lower(b.last_name)

  if (first1 === first2 && last1 === last2) return { type: 'exact', reason: 'Same name' }

  const plain1 = plainName(a), plain2 = plainName(b)
  if (plain1 && plain1 === plain2) {
    return { type: 'fuzzy', reason: 'Same name without the nickname, title or suffix' }
  }

  const email = lower(a.email)
  if (email && email === lower(b.email) && !isTeamInbox(email)
      && plain1 && plain2 && lastWord(plain1) === lastWord(plain2)) {
    return { type: 'fuzzy', reason: 'Same email and last name' }
  }

  return similarNames(first1, last1, first2, last2) ? { type: 'fuzzy', reason: 'Similar name' } : null
}

export function pairScore(a, b, match) {
  let score = 0
  const first1 = lower(a.first_name), last1 = lower(a.last_name)
  const first2 = lower(b.first_name), last2 = lower(b.last_name)
  if (first1 === first2) score += 50
  if (last1 === last2) score += 50
  if (levenshtein(first1, first2) === 1) score += 30
  if (levenshtein(last1, last2) === 1) score += 30
  if (levenshtein(last1, last2) === 2) score += 20
  if (first1[0] === first2[0]) score += 10
  // The strongest possible matches go right below the exact ones.
  if (match?.type === 'fuzzy' && match.reason !== 'Similar name') score = Math.max(score, 100)
  return score
}

// Every suggested pair, best first. `dismissed` holds "id-id" keys (ids sorted).
export function findDuplicatePairs(coaches, dismissed = []) {
  const skip = new Set(dismissed)
  const byProgram = new Map()
  const seen = new Set()
  for (const c of coaches || []) {
    // A record read twice is not a pair: merging it would delete the coach.
    if (seen.has(c.id)) continue
    seen.add(c.id)
    if (!byProgram.has(c.school_id)) byProgram.set(c.school_id, [])
    byProgram.get(c.school_id).push(c)
  }
  const pairs = []
  for (const group of byProgram.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j]
        if (skip.has([a.id, b.id].sort().join('-'))) continue
        const match = matchPair(a, b)
        if (match) {
          pairs.push({ coach1: a, coach2: b, matchType: match.type, reason: match.reason, score: pairScore(a, b, match) })
        }
      }
    }
  }
  return pairs.sort((x, y) => y.score - x.score)
}
