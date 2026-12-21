# Zuno T2 — implementation notes

## 1. Workspace isolation

`User` global identity hai. `Membership` batata hai ki is user ka **is workspace mein** kya role hai. Example: Priya Workspace A ki Admin aur Workspace B ki Viewer ho sakti hai. JWT mein workspace role permanently store nahi karte; database se current membership check karte hain. Isliye membership remove hone par valid JWT se bhi workspace access band ho jata hai.

`requireAuth` asks **“Who are you?”**. `requireWorkspaceRole` asks **“Can you act in this workspace?”**. Mutation ke transaction ke andar role dubara check hota hai. `teamPolicy.ts` actor aur target roles compare karta hai, isliye Admin kisi Admin ko manage ya promote nahi kar sakta.

## 2. Invite flow

1. Owner/Admin target email aur eligible role select karta hai.
2. Server random token banata hai, DB mein sirf SHA-256 digest save karta hai, aur raw token creation response mein ek baar deta hai.
3. Browser link mein token URL fragment mein rakhta hai, jo normal page request mein server ko nahi jaata. Teammate sign-in karke Accept dabata hai.
4. Transaction token digest, expiry, revocation aur email match check karta hai. Membership creation, accepted timestamp aur audit entry ek saath commit hote hain.

**Interview:** Transaction kyun? Agar membership ban gayi lekin invitation accepted mark nahi hua, retry inconsistent result de sakta hai. Transaction gives all-or-nothing; serializable isolation helps guard concurrent writes. Expiry/revocation old invites ko unusable banati hai.

## 3. Login and Redis

- Access token short-lived hai aur browser memory mein rehta hai. Refresh cookie browser handles; logout server-side refresh session revoke karta hai.
- Random JWT ID ensure karta hai ki same-second refresh mein bhi naya token different ho. Database current digest compare-and-swap style update karta hai.
- Redis fixed-window login/signup/refresh counters hold karta hai. Ek atomic operation counter increments plus expiry set karta hai; keys auto-expire. Limit cross par `429`; Redis failure par production auth `503`.
- Existing access token logout ke baad expiry tak valid ho sakta hai. Workspace access removal alag hai: membership lookup har request par fresh hai.

## 4. Frontend and AWS

React dashboard member directory, invitations, activity aur settings dikhata hai. Frontend controls usability ke liye; actual authority server decide karta hai. Same-origin API cookies/CORS setup simple rakhta hai.

EC2 host par Caddy HTTPS terminate karta hai. Express built React files aur API serve karta hai. PostgreSQL permanent data store hai, Redis temporary counters rakhta hai. Migration container ka kaam schema update karna hai, app container ka kaam requests serve karna hai. Docker volume, verified backups aur spending alerts separate concerns hain.

## 5. Git and tests

`zuno-t1` baseline hai. T2 patch local `zuno-t2` branch par apply karo, changes inspect karo, then apne normal Git se commit/push karo. `npm test` basic and policy checks chalata hai; dedicated disposable PostgreSQL par integration suite signup, invite/role changes, cross-workspace denial and session flows exercise karta hai. AWS deploy ko tabhi verified bolo jab real domain par HTTPS aur app smoke check pass ho.
