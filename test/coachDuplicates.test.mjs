// Dedup Coaches: which pairs are suggested. Run: node test/coachDuplicates.test.mjs
import assert from 'node:assert/strict'
import { matchPair, findDuplicatePairs, isTeamInbox, plainName } from '../src/lib/coachDuplicates.js'

let id = 0
const c = (first_name, last_name, email = null, school_id = 's1') => ({ id: `c${++id}`, first_name, last_name, email, school_id })
const kind = (a, b) => {
  const there = matchPair(a, b), back = matchPair(b, a)
  assert.deepEqual(there, back, `order matters for ${a.first_name} / ${b.first_name}`)
  return there?.type ?? null
}

// Pairs the page missed before 28 Dec 2026
assert.equal(kind(c('Tim', 'Walters', 't@omavs.com'), c('Timothy', 'Walters', 't@omavs.com')), 'fuzzy')
assert.equal(kind(c('Tim', 'Walters'), c('Timothy', 'Walters')), 'fuzzy')
assert.equal(kind(c('Kim', 'McGowan'), c('Kimberly', 'McGowan')), 'fuzzy')
assert.equal(kind(c('Daniel', '"Dani" Vieyra'), c('Daniel', 'Vieyra')), 'fuzzy')
assert.equal(kind(c('Dr.', 'Bob Cowman'), c('Bob', 'Cowman')), 'fuzzy')
assert.equal(kind(c('Lyle', 'Martin, Jr.'), c('Lyle', 'Martin')), 'fuzzy')
assert.equal(kind(c('Jose', 'Luis Torres II'), c('Jose', 'Luis Torres')), 'fuzzy')
assert.equal(kind(c('Stephanie', 'M. Banuelos-Valencia'), c('Stephanie', 'Banuelos-Valencia')), 'fuzzy')
assert.equal(kind(c('Melvin', 'Nuno Gourgel', 'n@uvu.edu'), c('Nuno', 'Gourgel', 'N@uvu.edu')), 'fuzzy')

// What it already caught
assert.equal(kind(c('Ana', 'Silva'), c('ana ', 'SILVA')), 'exact')
assert.equal(kind(c('J.', 'Smith'), c('Jonathan', 'Smith')), 'fuzzy')
assert.equal(kind(c('Mike', 'Waldron'), c('Michael', 'Waldrum')), 'fuzzy')
assert.equal(kind(c('Jon', 'Lee'), c('John', 'Lee')), 'fuzzy')

// Different people
assert.equal(kind(c('Tim', 'Vom Steeg', 'menssoccer@athletics.ucsb.edu'), c('Carson', 'Vom Steeg', 'menssoccer@athletics.ucsb.edu')), null)
assert.equal(kind(c('Chris', 'Grassie', 'msoccer@marshall.edu'), c('Brian', 'Grassie', 'msoccer@marshall.edu')), null)
assert.equal(kind(c('Kyle', 'Christensen', 'k@weber.edu'), c('Alyssa', 'Christensen', 'a@weber.edu')), null)
assert.equal(kind(c('Ana', 'Silva', 'x@y.edu'), c('Meg', 'Nemnich', 'x@y.edu')), null)
assert.equal(kind(c('Al', 'Lee'), c('Alexander', 'Lee')), null)

assert.equal(isTeamInbox('delawarewomenssoccer@udel.edu'), true)
assert.equal(isTeamInbox('twaltersii@omavs.com'), false)
assert.equal(plainName({ first_name: 'Dr.', last_name: 'Bob Cowman' }), 'bob cowman')

// Missing names never crash the page or match each other's surnames
assert.equal(kind(c(null, 'Silva'), c('Ana', null)), null)

// The list: one program only, ignored pairs left out, exact first, never a record with itself
{
  const a = c('Ana', 'Silva'), b = c('Ana', 'Silva'), t1 = c('Tim', 'Walters', 't@o.com'), t2 = c('Timothy', 'Walters', 't@o.com')
  const elsewhere = c('Ana', 'Silva', null, 's2')
  const got = findDuplicatePairs([t1, t2, a, b, elsewhere, a])
  assert.deepEqual(got.map(p => [p.coach1.last_name, p.matchType]).slice(0, 1), [['Silva', 'exact']])
  assert.ok(got.every(p => p.coach1.id !== p.coach2.id && p.coach1.school_id === p.coach2.school_id))
  assert.ok(got.some(p => p.reason === 'Same email and last name'))
  const key = [t1.id, t2.id].sort().join('-')
  assert.ok(!findDuplicatePairs([t1, t2], [key]).length)
}

console.log('coachDuplicates: all checks passed')
