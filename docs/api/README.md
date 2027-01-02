# The contract of the API

What a client of the API builds on: the Android application, a script, another front end.

| Where | What it is |
|---|---|
| [`openapi.json`](openapi.json) | An OpenAPI 3.1 description: every route with who may ask it, its limit, what it takes and what it answers with, and every schema in full. |
| [`routes.md`](routes.md) | The same routes as a list to read. |
| [`errors.md`](errors.md) | Every code a request is refused with, the status it comes with, and its sentence in each language. |
| [`errors.json`](errors.json) | The same codes as data for a client to copy: each with its statuses and its sentence in each language. |
| [`apps/web/messages/`](../../apps/web/messages/) | The message catalogue: one file a language, with the same keys in each. A client that speaks a language shows the texts of that file. |
| [`packages/shared/`](../../packages/shared/) | The schemas themselves (Zod, with their TypeScript types), as the API checks requests with them and the web application reads answers with them. |

## What holds

- **The four files here are written from the code**, by `npm run contract`: the routes from the controllers, the schemas from `packages/shared`, the codes from the source and the catalogue. A test fails when a file is not what the command writes, so a route, a schema or a text that changes shows as a change of these files in the same commit.
- **Every answer is checked.** A route declares the schema it answers with, and the integration tests hold every answer of every route to it: one the schema refuses, a field the schema does not name, and a field it names that is missing each fail the test in which they appear.
- **Every request is checked before a handler sees it**: a body, a query string and a value in a path each go through a schema, and what a client may send has an upper bound.
- **The routes the running application answers are the routes listed**, no more and no fewer: a test compares the two.
- **Every code has a sentence in every language**, and the languages have the same keys, the same arguments and the same tags.

## Asking

- **A session.** `POST /api/auth/login` answers with an access token, good for a quarter of an hour, and a refresh token. The access token goes with every request as `Authorization: Bearer <token>`; `POST /api/auth/refresh` gives a new pair for the refresh token, which is good once. A browser asks with the header `X-Session-Transport: cookie` and gets its refresh token as a cookie no script can read, never in an answer. An account with a second factor is answered with a challenge first (`POST /api/auth/login/second-factor`).
- **A client that keeps its own tokens** (an app on a phone, a script) follows four rules, as the web application does with its cookie:
  - It asks for a new access token only when a request is answered 401 with `UNAUTHORIZED` or `INVALID_ACCESS_TOKEN`. Another 401, such as `INVALID_PASSWORD` for a wrong current password, is about the request, and asking again with a new token would send it twice.
  - It refreshes once for every request that met the same expired token, with a key in `Idempotency-Key` (see *A change sent again*): a refresh that nothing answered is sent again with the same key. Under another key or none, a refresh token used a second time within ten seconds of its first use is answered 409 `SESSION_JUST_REFRESHED`: the pair the first refresh got is the one to go on with. Used again later, it ends the session while it is one of the twenty tokens the session used last; an older one is refused (401 `INVALID_REFRESH`) and the session goes on.
  - Only a refresh answered 401 (`INVALID_REFRESH`) ends the session. A refresh answered with anything else, a 409, a 429, a 5xx or nothing at all, says nothing about the tokens: the client keeps them and tries again later.
  - It names itself at the start of `User-Agent`, as `DietApp-Android/1.0 (Android 15)`: the name before the first slash, with the system where the header names one, is what the account's list of sessions (`GET /api/users/me/sessions`) calls the session.

  A refresh token is good for `refreshExpiresIn` seconds of the sign-in answer (30 days unless the instance sets another), a session for at most 90 days however often it is refreshed (`JWT_SESSION_TTL`), and `POST /api/auth/logout` ends it.
- **A browser signed in by a client that keeps its own tokens.** To open a page of the web application signed in, the client asks `POST /api/auth/browser-code` with its refresh token. That is a refresh: it is made one at a time with the client's other refreshes, the pair in the answer replaces the client's own, and the answers mean what a refresh's mean (401 `INVALID_REFRESH` ends the session, 409 `SESSION_JUST_REFRESHED` says another request has the pair). The answer's `code` is good for `codeExpiresIn` seconds and once. The client opens `<web application>/from-the-app#code=<code>&next=<page>` in the browser, with the code in the fragment and never in the path or the query; `next` is the page to go on to, as the sign-in page's `next` is. That page shows whose account the code is for and signs the browser in only when its reader says so. The browser's session lasts a day and takes the place of the one the browser had. One account gets at most 30 codes in an hour (429 `BROWSER_CODES_USED_UP`); a client that gets no code opens the page itself, to be signed in to there.
- **The language.** `Accept-Language` says in which language names and texts are answered; English without it.
- **The day.** `X-Client-Date` says which day it is for the user, as `2026-03-01`: which plan is under way and which days have passed goes by it. The API takes it when it is the server's day, the one before or the one after.
- **A change sent again.** An answer can be lost after its request was carried out. Browsers and network libraries then send a request again by themselves, a `POST` as well, and somebody who was told that nothing answered presses again. So a client sends every request that changes something with a key of its own choosing in `Idempotency-Key`, random, such as a UUID, and the same request again with the same key. It is carried out once, and one that comes while the first is at work waits for it. Once there was an answer, the next change takes a new key, also where it asks for the same. A request without the header is carried out as it comes.
  - *An addition* (a weight, water, an entry of the diary, a day of it copied, something put into the pantry or the freezer, a meal of one's own in a plan; each says so in its description): the API keeps the key with the account for a week and answers from what the first one wrote, as that is now (for a meal of one's own, the plan without a rebalance). The same key with another request is refused with 422 `IDEMPOTENCY_KEY_REUSED`.
  - *A refresh*, and a code for a browser: for a day the used refresh token is answered with the same next one as before, as long as that was not used. The key tells the client that used the token from somebody who has a copy of it, so it has to be one that nobody can guess, and is kept with the token until the next pair has come.
  - *Every other change* is answered with the very answer the first one got, its status and its cookies included, for ten minutes and twenty times at most (429 `RATE_LIMITED` after that). The same request is one with the same key, route and body, of the same session: an access token that was renewed in between makes no difference. An answer of 408, 425, 429 or 5xx is not kept, and the request is carried out anew. The answers are in the memory of the process that gave them, and go with it.
- **A refusal** is an `ApiError`: `statusCode`, a code in `error`, an English sentence in `message`, `issues` where a request failed its schema (`VALIDATION_FAILED`), and `details` where the code has more to say. What a person is shown is `errors.<code>` of their language.
- **Limits.** A route's own limit is in the list of routes and as `x-rate-limit` in the description; everything else is under the general limit of the instance. A request over a limit is answered with 429 and, where the wait is known, `Retry-After`.

## Looking at it

With `SWAGGER_ENABLED=true` an instance shows `openapi.json` at `/api/docs` and serves it at `/api/docs-json`. It is on in development and off in production unless switched on.

The version in the description is the version of the application. Until 1.0.0 the contract changes without a way to keep asking the old way: a change is a change of the files here.
