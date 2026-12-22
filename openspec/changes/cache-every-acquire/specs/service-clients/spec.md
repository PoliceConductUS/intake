## ADDED Requirements

### Requirement: The file download client takes the request and the attempt from its caller

The file download client SHALL let its caller name the operation and the parameters that decide the answer when the URL alone does not, and SHALL let its caller supply the attempt that makes the call. The request SHALL hold the URL, the operation and those parameters, and no parameters key when the caller names none.

#### Scenario: Two form posts to one URL

- **WHEN** two calls post to one URL with different parameters
- **THEN** each has its own call result

#### Scenario: A plain download

- **WHEN** a caller names no operation and no parameters
- **THEN** the request is `{ service: "download", operation: "get", url }`, with no parameters key

### Requirement: The client records what a caller's attempt returns

The file download client SHALL record what a caller's attempt returns: a file, a JSON response, an item failure or an outage. An attempt that throws SHALL fail the command, and nothing SHALL be recorded for it.

#### Scenario: An attempt throws

- **WHEN** a caller's attempt throws
- **THEN** the command fails naming the call, and its call result is unchanged

#### Scenario: An attempt rejects an answer

- **WHEN** a caller's attempt returns an item failure because the answer fails its check
- **THEN** the call result records an item failure with the attempt's message, the call is not retried, and the host's later calls are made

#### Scenario: An attempt reports an outage

- **WHEN** a caller's attempt returns an outage on every try
- **AND** the host check, run again, also fails
- **THEN** the client retries it, then records a failed outcome with `retryAfter` and skips the host's later calls that the cache does not answer

### Requirement: The download host check uses the client's own fetch

The check before the first call to a download host SHALL use the client's own fetch, never a caller's attempt.

#### Scenario: The first call to a host has an attempt

- **WHEN** the first uncached call to a host is made with a caller's attempt
- **THEN** the host check is made with the client's own fetch, and the attempt is called only for that call's request

### Requirement: A download request holds no session state

A download request SHALL NOT hold anything a session hands out: a view state, an event validation value, a cookie, a session or page token, an action ID or a request counter.

#### Scenario: The same request in a new session

- **WHEN** a call is made in a new session whose session state differs from the session of an earlier call with the same URL, operation and parameters
- **THEN** it has the same fingerprint, and the earlier answer is returned without a call while it stands

## RENAMED Requirements

- FROM: `### Requirement: An outage skips the service's later calls`
- TO: `### Requirement: An outage during a command skips, and does not stop it`

## MODIFIED Requirements

### Requirement: A client tells an item failure from an outage

A client SHALL treat an empty answer as a success. A 4xx answer other than 401, 403 and 429, a model refusal or an unusable answer SHALL be a failure of that item, recorded and returned to the caller. Any other failure that outlasts the retries (no answer, a connection error, 429, 5xx, 401, 403, an account or credit error) SHALL be an outage only when the service check, run again, also fails; otherwise it SHALL be a failure of that item. For a call made by a caller's attempt, the attempt SHALL sort its answer into an item failure or an outage. The client SHALL record an item failure as the attempt says, and SHALL treat an outage that outlasts the retries as an outage only when the host check, run again, also fails; otherwise it SHALL be a failure of that item. The file download client's host check SHALL use its own fetch.

#### Scenario: One document is missing

- **WHEN** a download answers 404 for one document
- **THEN** the caller receives the failure and the command continues with the next record

#### Scenario: A search finds nothing

- **WHEN** a CourtListener search answers with no results
- **THEN** the outcome is succeeded with an empty answer

#### Scenario: One item's server error

- **WHEN** a call answers 500 through every retry and the service check run again answers
- **THEN** the call is a failure of that item and later calls to the service are made

#### Scenario: An attempt sorts its own answer

- **WHEN** a caller's attempt returns an Oregon page its parser rejects as an item failure, or a page out of sequence as an outage
- **THEN** the client records the first as a failure of that item
- **AND** after the retries treats the second as an outage when the host check run again also fails, and as a failure of that item otherwise

#### Scenario: The host check uses the client's own fetch

- **WHEN** a caller supplies its own attempt for a download
- **THEN** the host check is made with the file download client's own fetch, not the caller's attempt

### Requirement: An outage during a command skips, and does not stop it

When a service goes down after a command has started, the client SHALL record the failed outcome with a `retryAfter` taken from the service's `Retry-After` header when given and one hour after the failure otherwise, SHALL return "skipped" for that call and for every later call to that service in the command that the cache does not answer, without trying the service again, and SHALL NOT itself fail the command. The next command SHALL check the service again. A call SHALL be skipped only for an outage. A caller whose output needs a skipped answer decides whether its command fails; the acquires that `config-driven-source-import` names fail at their end.

#### Scenario: The service stops answering partway through

- **WHEN** a request times out and its retries time out, with records still to process
- **THEN** the client returns "skipped" for that call and makes no further call to that service in the command
- **AND** the command goes on with the calls that do not need that service

#### Scenario: The next run

- **WHEN** the command runs again after the `retryAfter` time and the service answers
- **THEN** the skipped calls are made
