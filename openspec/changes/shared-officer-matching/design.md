## Context

Measured on 2026-12-19 on the saved CourtListener cases that name the agency, its city or its county: the present matcher makes 4,227 links. Looking for name variants in the party text makes 6,691, of which 3,902 are the same. The words beside the match were:

| Beside the match                                      | Links |
| ----------------------------------------------------- | ----- |
| Nothing                                               | 4,484 |
| A rank, suffix, number or standard wording            | 1,404 |
| A word that can be a name ("Jesus" in Jesus A. Perez) | 654   |
| Another word ("Regional Director")                    | 149   |

The last two rows hold right and wrong matches. They are 803 links and about 600 different party lines.

## Decisions

1. **Input.** `resolvePersonnel({ agencyId, text, recordDate })`. `recordDate` is a date or `null`; it cannot be left out. Officers are only looked up within one agency.
2. **Who can match.** Officers of the agency whose job started on or before `recordDate`. A job with no start date can match.
3. **Candidates.** An officer is a candidate when the text has their last name and a form of their first name, as whole words. Capitals, accents, punctuation and repeated spaces are ignored.
4. **The person's name.** Words on a fixed list of ranks and standard wording are left out of the text. If a candidate matches what remains (decision 6), that is the link. If none does, AI is asked for the name in the text, and the candidates are compared with its answer.
5. **Variants, on both sides.** The same function makes the variants of the officer's name and of the person's name:
   - First name: as written, its initial, its short names, and the names it is short for (Robert and Bob, both ways).
   - Middle name: as written, its initial, or left out.
   - Last name: as written. Names of two parts match with a space or a hyphen. Last name first, only with a comma after it.
6. **Longest name.** Two names match when the longest form of either one, its name as written, is among the variants of the other.

   | Text                   | Officer            | Match | Why                                                 |
   | ---------------------- | ------------------ | ----- | --------------------------------------------------- |
   | Emanuel Preston Gibson | Emanuel Gibson     | Yes   | "Emanuel Gibson" is a variant of the text's name    |
   | Jeffrey Wayne Cotton   | Jeffrey W Cotton   | Yes   | "Jeffrey W Cotton" is a variant of the text's name  |
   | Bob J Smith            | Robert James Smith | Yes   | "Bob J Smith" is a variant of the officer's name    |
   | Robert Thomas Smith    | Robert James Smith | No    | They share "Robert Smith", but neither longest form |
   | Jade Phuong Tran       | Phuong Tran        | No    | The first name is never left out                    |

7. **The AI question is about the text only.** It is not told which officer is a candidate, so one answer serves every officer, case and agency:

   > This is text from a court case or article. If it names one person, answer with type `name` and the person's full name, exactly as written, without titles, ranks, jobs, agencies or legal wording. If it does not, answer with type `not-name`. If you are not sure, answer with type `unknown` and the reason in one short sentence.

   Up to 50 texts go in one call. The answer is JSON checked against a schema, which `claude-code-client.ts` already does:

   ```json
   {
     "answers": [
       { "line": 1, "type": "name", "name": "Joe Longway" },
       { "line": 2, "type": "name", "name": "Jade Phuong Tran" },
       { "line": 3, "type": "not-name" },
       {
         "line": 4,
         "type": "unknown",
         "reason": "Could be a person or a company."
       }
     ]
   }
   ```

   JSON and not YAML: in YAML an unquoted surname Null, or a name with a colon, is read as something else.

8. **Checking the answer.** A name must appear word for word in its text. One that does not counts as `unknown`, and so does a missing answer or one that does not fit the schema. The schema requires `name` for type `name` and `reason` for type `unknown`, and allows neither for another type. `not-name` and `unknown` are no match.
9. **Only `name` and `not-name` are saved.** `unknown` is never saved, so the next run asks again. An answer is saved under the text, after the changes in decision 3, with the prompt and model. The same text is asked again only when the prompt or model changes.
10. **AI not available.** The text is `unknown`: no match in this run, and the next run asks again. The run goes on. Its log lists every `unknown` text with its reason: the one AI gave, or intake's own when AI was not reached or the answer was not valid.
11. **Two officers fit.** Neither is linked to that text. Both can still match other texts.
12. **Articles.** The text is the possible name and the two words on each side of it. It never goes past a line break. A shorter text is also more likely to have a saved answer.
13. **Variants are made once for each name in a run** and kept in memory. They are not saved to disk: making them is fast, and saved ones would be out of date when the library or rules change.
14. **One module in intake makes the variants.** `src/shared/names/name-variants.ts` takes the name in parts, `{ prefix, first, middle, last, suffix }`, and returns the list of its variants. Only `first` and `last` are required. It does not compare names or mark any variant: the caller decides what is a match. The officer's parts come from `personnel`. `resolvePersonnel` is the caller. It splits the person's name from the text into parts (rank and suffix from fixed lists, then first, middle and last, with the candidate's last name showing where a two-part last name starts), asks for the variants of both names, and applies decisions 6, 11 and 15.
15. **Suffix.** Two names that both have a suffix must have the same one: Jr does not match Sr. When only one has a suffix, it is ignored. Only Jr, Sr and I to V count: 11,103 officers have a stored suffix, and a few are stray letters such as F, R and M. The prefix is never compared.
16. **Short names** are in `src/shared/names/short-names.yaml`, grouped by full name and looked up in both directions. The list comes from `names.csv` in `NickCrews/nicknames` (Apache License 2.0) and is edited here: pairs that are two different names, such as Robert and Billy, are removed, and missing short names are added. The variants module is given the list; nothing else reads it.

17. **Several jobs at one agency.** A person with more than one job there is one person, not two. The link goes to the job that started most recently on or before `recordDate`. In the test, 1,148 of 5,946 links were to such a person.

## Measured

Decisions 3 to 6 and 11 were run on the same saved cases, with a short list of short names made for the test and without AI: 5,946 links, including 4,051 of the 4,227 made today. 115 party lines fit two or more officers. 1,157 different lines would go to AI, about 24 calls.

## Risks / Trade-offs

- Two people with the same full name cannot be told apart. _Walker v. FBI_ stays linked to an FBI officer of that name.
- Short names add matches and also ties: "Bob Smith" fits both Robert Smith and Bobby Smith.
- Spelling differences that match today, such as "Rusell Garza" for Russell Garza, no longer match.
- The transform now calls AI. A first run asks over a thousand texts on the Claude subscription; later runs read the saved answers.
- While AI is not available, some links are missing until a later run.
