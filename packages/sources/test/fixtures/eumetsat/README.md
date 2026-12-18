# EUMETSAT's login page

`login-page-20261218.html` is the page EUMETSAT's sign-in site answered on
18 December 2026 at about 00:40 UTC to a request with no sign-in: the
authorisation address (`/cas/oidc/oidcAuthorize`, with a PKCE challenge,
as EUMDAC 4 builds it) redirected once to `/cas/login?service=…`, which
answered this page with HTTP 200, setting two cookies (a session and a
server route).

It is kept as received except for one thing: the two copies of the
form's hidden `execution` value, 6,749 characters of server state for
that one visit, are replaced by `one-time-value-removed`. The tests read
the form from this page as the app reads the live one.
