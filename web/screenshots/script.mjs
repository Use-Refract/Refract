// What the scripted model (fake-model.mjs) says and edits, shared with the screenshots.

// The abstract's second sentence, before and after the assistant's edit.
export const wordy =
  'We analyse ten years of mooring data and we find that the tides modulate the upwelling in a way that has not really been described before.'
export const direct = 'Ten years of mooring data reveal a previously undescribed tidal modulation of upwelling.'

export const request = 'Make the second sentence of the abstract more direct.'
export const reasoning =
  '**Reading the abstract.** The second sentence hedges: "we find that" and "not really" weaken the claim. I will state the finding directly and keep the 18% figure, which the results support.'
export const reply =
  "I tightened the abstract's second sentence: it now states the finding directly, without *we find that* or *not really*. The numbers and the rest of the abstract are unchanged."

// The sentence the "Improve" quick action rewrites, and its rewrite.
export const rough = 'Tides are usually treated as noise in this balance, and this is something we want to test here.'
export const improved = 'Tides are usually treated as noise in this balance, an assumption we test here.'
