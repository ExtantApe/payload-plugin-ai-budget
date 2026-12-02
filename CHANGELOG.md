# Changelog

## Unreleased

- Docs only: the comment in `isNoCredit` now says what the code does. A status of NaN or a fraction such as 403.5 passes the 4xx range check, and a non-number `status` is skipped in favor of `statusCode`, so either can pause with a billing body. Both err safe. Tested: typecheck and all 45 tests pass. Not tested: no behavior changed, so no new tests.
- `anthropicProvider.isNoCredit` reads the HTTP status from `status` or `statusCode` (the AI SDK's `APICallError` uses `statusCode`), and the response body from `error` or `data`. The rules are unchanged: a 402, a 4xx of type `billing_error`, or the 400 credit-balance message. A 429 rate limit, a 5xx and an error with no numeric status stay ordinary errors and pause nothing.
- `onCreditsOut` now also receives `provider`, the name of the provider whose call ran out. The pause and the one-notice-per-run-out behavior were already in 0.1.1; a hook that throws is logged, and calls stay paused.
- Tested: 45 integration tests with fake errors shaped like the SDKs'. The new one covers `statusCode` and `data` for each run-out kind, a 429 and a 500 that mention credit, a non-numeric status, the pause through the plugin with `statusCode`, the refused call that never reaches the provider, and one notice carrying the provider name. Not tested: a real API call, a real out-of-credit answer, the AI SDK itself (its error shape is copied from its documented fields), a real site.

## 0.1.1 (2026-11-29)

**This is not a security release. A host that throws its own errors from a call must put the provider's HTTP status and response body on them, or a real run-out is recorded as an ordinary error.** Errors from the provider's SDK already carry both.

- `anthropicProvider.isNoCredit` now reads the HTTP status and the error type before the message. Out of credit is a 402, a 4xx whose type is `billing_error`, or a 400 `invalid_request_error` whose message says the credit balance is too low. A 5xx, a network error, an error with no status and a thrown value that isn't an Error take the ordinary error path, so a message that only mentions credit or billing no longer pauses every job. An error thrown by your own code needs the status and the response body on it, as the provider's SDK gives them, to count as a run-out. Tested: 29 integration tests with fake errors shaped like the SDK's, 7 of them new, and 6 of those failed on the old code. Not tested: a real API call, a real out-of-credit answer from the provider, a real site.
- Test audit after 0.1.0: 15 more tests, with no change to the plugin's code. They cover signed-out visitors, no updates or deletes through the API, the state collection's access, the ledger's fields, logs that carry no key or prompt, two more fail-closed reads, caps summed over many records, a $0 cap, the Notifications path with its fallbacks, the start-up warning, and the 75% and 90% marks. Tested: 44 integration tests in the suite, with fake answers and a stand-in for Notifications, and a one-line mutation of the source for each new test. Not tested: a real API call, the real Notifications plugin, a real site.

## 0.1.0 (2026-11-13)

First version, from the platform's API cost ledger design and the owner's decision to make it a plugin: the ledger, caps that stop jobs cleanly and fail closed, dated prices with an Anthropic adapter, the credits-out pause with an hourly probe and one notice per run-out, the three-month auto-reload suggestion, the spend summary, and seeded test data that never counts toward a cap.

After the security read of 950abe1: answers with no usage are recorded as unpriced (with `recordUsage` for batch results), any job probes when no probe job is named, token counts and price tables are checked, job names match exactly, and run-outs flip the state atomically with a notice that survives failures.

Tested: 22 integration tests with fake answers, and a mutation check on 21 guards. Not tested: a real API call, a real site.
