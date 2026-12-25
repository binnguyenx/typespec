---
changeKind: fix
packages:
  - "@typespec/compiler"
---

Validate object values against constraints set on the model properties (`@minLength`, `@maxLength`, `@minValue`, `@maxValue`, `@minValueExclusive`, `@maxValueExclusive`, `@minItems`, `@maxItems`). Previously only constraints set on the property type were checked.

```tsp
model Foo {
  @maxLength(3) name: string;
}

const foo: Foo = #{ name: "abcde" }; // now reports an error
```
