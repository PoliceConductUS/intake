# Verification

## 1.3 The matcher on the saved party lines (2026-12-20)

The parties in the newest CourtListener acquisition, all cases, with a name reader that only counts. The counts are not comparable with those in the design, which counts only cases in which one party has the whole searched name.

| Result                                                       | Party lines |
| ------------------------------------------------------------ | ----------- |
| No candidate (`no-officer`)                                  | 4,423,344   |
| `not-a-person`                                               | 14,777      |
| Matched without AI                                           | 6,303       |
| Goes to AI                                                   | 3,726       |
| Fit two or more officers without AI (old `several-officers`) | 219         |
| All                                                          | 4,448,369   |

The `several-officers` result no longer exists: decision 23 links the first officer in its order instead.

- 2,095 different texts go to AI, which is 42 calls.
- 125 different texts fit two or more officers without AI.
- The run took 57 seconds, so officers are not looked up by a word of their last name first.

## 1.4 One batch with the real Claude client (2026-12-20)

50 of the texts that go to AI, taken at even steps through the list, with a temporary folder as the cache.

- Claude accepted the schema. One call took 10 seconds.
- 50 of 50 answers had type `name`: 45 texts with one name and 5 with several. None had a word that is not in the text.
