# Changelog

## 0.4.1

- Bulk list, pasted text: every address is read as it is written. `<jo@example.com>` was sent with its brackets, and addresses separated by `|` or written as `mailto:` links were lost.
- Bulk list, from items: `Jo <jo@example.com>` is read as `jo@example.com`. It used to be left out.

## 0.4.0 (2026-12-17)

- New verdict `risky`, in the judgement band like `catchall`: We tried to check this mailbox, but its mail server could not be reached, refused our check, or accepted the address without any proof. It may exist or not. Charged like every verdict. Only unknown is free.
- `unknown` now only means that we could not check the address this time. It stays free.
- New fields on each result, passed through from the API:
  - `catchAllDomain` (`yes`, `no`, `unknown`): whether the domain accepts every address. `catchAllResolved` (true or false): whether the domain is catch-all and the address still got a clear verdict, valid or invalid. Both are missing or null on older results, which means "not known".
- New counts in the `summary` of a bulk job: `catchAllResolvedValid` and `catchAllResolvedInvalid`.
- `valid_catchall` is retired: the API no longer returns it. Such an address is now `catchall` (judgement band) when it could not be confirmed, or `valid` or `invalid` with `catchAllResolved` true when it was. If a Switch or IF node of your workflow tests `status` for `valid_catchall`, test `band` instead, or `catchAllResolved`. Older results that still carry it are read as before, in the safe band.
- No node option was removed and saved workflows keep their settings.
