const test = require('node:test');
const assert = require('node:assert/strict');
const { hasAbuse } = require('../src/moderation/wordFilter');

test('abuse is found, also when it is disguised', () => {
  for (const text of [
    'Fuck this umpire', 'fuuuuck', 'f*ck off', 'f**k you', 'F U C K you', 'f.u.c.k', 'fück', '𝓯𝓾𝓬𝓴', 'f\u200buck', 'you b1tch', 'a$$holes', "I'll kill you",
    'abe CHUTIYA', 'chutiyaaaa', 'bhen chod', 'अबे चूतिये!', 'भोसड़ी के',
  ]) assert.ok(hasAbuse(text), text);
});

test('a rude word is fine about a shot, but not about another fan', () => {
  for (const text of [
    'you idiot', 'You are an absolute moron', 'u r such a loser', 'you’re trash', 'tu kutta hai', 'तुम बेवकूफ हो',
  ]) assert.ok(hasAbuse(text), text);
  for (const text of ['Stupid shot. What an idiot!', 'You call that a stupid shot?', 'you are not stupid']) assert.ok(!hasAbuse(text), text);
});

test('cricket talk gets through', () => {
  for (const text of [
    'catch chod diya yaar', 'catch chut gaya', 'garmi ki chuttiya', 'ganda shot', 'कैच छोड़ दिया',
    'Full house at the Wankhede', 'Dickwella to Cummins', 'Sussex, Assam and the Gujarat Titans', 'Randiv needs a therapist after that over',
    'You beauty!', 'That yorker killed him', '455/5, then 4 4 4 1 0 5 W', '100* off 55 balls', 'golden duck', '😂😂😂', 'நல்ல ஷாட்',
  ]) assert.ok(!hasAbuse(text), text);
});
