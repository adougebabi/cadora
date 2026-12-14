# Security policy

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository
([private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Include what is affected, how to reproduce it, and the impact you see. We aim to acknowledge a report within a few
days and will keep you posted on the fix. Once a fix is released we credit you in the advisory, unless you would
rather not be named.

## Supported versions

Fixes go into `dev` and ship in the next stable release. Only the latest stable release (`:latest`) gets security
fixes; there are no backports to older versions yet.

## Scope notes

Cadora runs coding agents on your machines with your credentials. By design a space executes commands from the
tasks it is given, so treat the server's login like SSH access to every joined space: use a long password, put the
server behind HTTPS, and do not expose port 8740 directly to the internet.
