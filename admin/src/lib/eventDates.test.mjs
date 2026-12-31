import assert from 'node:assert/strict'
import {isPastEvent,isCurrentEvent} from './eventDates.mjs'
const now=Date.parse('2026-12-31T20:00:00Z')
const past={date:'2026-12-31T18:00:00Z',is_active:true}
assert.equal(isPastEvent(past,now),true)
assert.equal(isCurrentEvent(past,now),false)
assert.equal(isCurrentEvent({...past,end_time:'2027-01-01T00:00:00Z'},now),true)
assert.equal(isPastEvent({...past,end_time:'2026-12-31T20:00:00Z'},now),true)
assert.equal(isCurrentEvent({date:'2026-12-31T19:10:00Z',is_active:true},now),true)
assert.equal(isCurrentEvent({date:'2027-01-02',is_active:false},now),false)
assert.equal(isCurrentEvent({date:'2027-01-02',is_active:true},now),true)
console.log('Event date checks passed')
