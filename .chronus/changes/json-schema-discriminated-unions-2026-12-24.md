---
changeKind: fix
packages:
  - "@typespec/json-schema"
---

Emit `@discriminated` unions as a `oneOf` where each variant requires its discriminator value, and include the envelope when the union uses one.
