# How a court case is matched to an officer

The owner's procedure, 2026-12-20 (the saved match's key and reuse: owner, 2026-12-20; its value, the first run's results: a link for each person matched and the reason for each person not matched, saved only when at least one matched: owner, 2026-12-21 and 2026-12-22). Built. `data acquire` finds the cases
(`courtlistener-agency-search`), and `data transform` matches the parties
(`design.md` decisions 2 and 23 to 25); the result is the same as this one
procedure. Where this file and `design.md` differ, `design.md` holds.

## Finding the cases

```text
For each agency
  Search the text of complaints for the agency's name, alternate names and
  short forms, in the federal district courts of the agency's state
  For each case found
    Does CourtListener have the text of a complaint, original or amended?
      (the newest complaint with text is used)
      no  -> next case
      yes -> take the latest of them
    Does that complaint name the agency?
      no  -> next case; never compared with this agency's officers
      yes -> the case is kept for this agency
```

## Matching the parties of a case

```text
Agencies of the case: every agency that kept it, the one with the most
agency_personnel rows first, then the lowest agency.id
For each party of the case
  Is a match saved for this case and this party text?
    yes -> return its saved results as they are, never checked again;
           next party
    no  -> read the names of the people it names (a plain name, or AI)
           (names are read only when the party has a candidate at an agency
           of the case)
           For each name
             for each agency of the case, in the order above
               for each officer of the agency in range, in the order below
                 fits  -> link; next name
                 no    -> next officer
               no officer fits -> next agency
             no agency fits -> no link
           Did at least one name link?
             yes -> save the results (links and reasons) as the match of
                    this case and this party text
             no  -> save nothing; the next run tries again
```

In range: the case was filed on or after the agency_personnel row's start, and no later than
the agency_personnel row's end plus the filing period of the agency's state. An agency_personnel row with no
start or no end has no limit on that side. This range is for filing dates; for
the date of an event (a video, an article, a report) only the start counts.

Order of the officers of one agency: `design.md` decision 23, in short the
closest name fit, then the longest service, then the agency_personnel row's ID.

Matching rules: the name rules of `design.md` decisions 3 to 6, with AI asked
when the party's text is more than a plain name.

## Owner rulings of 2026-12-20

- A short form inside another agency's name does not count ("Houston Police"
  in South Houston Police Department): `courtlistener-agency-search` decision 9.
- The US Supreme Court is not searched.
- The search starts at the earliest start date of any officer the agency has
  ever had, because a case can match an officer who has left.

## Later (owner, 2026-12-20)

- Request from CourtListener the complaints it does not have.
