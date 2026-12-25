import { describe, expect, it } from "vitest";
import { expectDiagnosticEmpty, expectDiagnostics } from "../../../src/testing/index.js";
import { Tester } from "../../tester.js";
import { diagnoseUsage } from "./utils.js";

describe("reject values that break a constraint set on the property", () => {
  it.each([
    ["@minLength", `@minLength(3) prop: string`, `"ab"`],
    ["@maxLength", `@maxLength(3) prop: string`, `"abcd"`],
    ["@minValue", `@minValue(3) prop: int32`, `2`],
    ["@maxValue", `@maxValue(3) prop: int32`, `4`],
    ["@maxValue(0)", `@maxValue(0) prop: int32`, `1`],
    ["@minValueExclusive", `@minValueExclusive(3) prop: int32`, `3`],
    ["@maxValueExclusive", `@maxValueExclusive(3) prop: int32`, `3`],
    ["@minItems", `@minItems(2) prop: string[]`, `#["a"]`],
    ["@maxItems", `@maxItems(1) prop: string[]`, `#["a", "b"]`],
    ["optional property", `@maxLength(3) prop?: string`, `"abcd"`],
    ["nullable property", `@maxLength(3) prop: string | null`, `"abcd"`],
    [
      "property stricter than its scalar",
      `@maxLength(3) prop: Name`,
      `"abcd"`,
      `@maxLength(5) scalar Name extends string;`,
    ],
  ])("%s", async (_, prop, value, other = "") => {
    const { diagnostics, pos } = await diagnoseUsage(`
      ${other}
      model Test { ${prop}; }
      const test: Test = #{ ┆prop: ${value} };
    `);
    expectDiagnostics(diagnostics, { code: "unassignable", pos });
  });

  it("explains which constraint is broken", async () => {
    const diagnostics = await Tester.diagnose(`
      model Test { @maxLength(3) prop: string; }
      const test: Test = #{ prop: "abcd" };
    `);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("@maxLength(3)");
  });
});

describe("accept values that satisfy the constraint", () => {
  it.each([
    ["@minLength", `@minLength(3) prop: string`, `"abc"`],
    ["@maxLength", `@maxLength(3) prop: string`, `"abc"`],
    ["@minValue", `@minValue(3) prop: int32`, `3`],
    ["@maxValue", `@maxValue(3) prop: int32`, `3`],
    ["@minValueExclusive", `@minValueExclusive(3) prop: int32`, `4`],
    ["@maxValueExclusive", `@maxValueExclusive(3) prop: int32`, `2`],
    ["@minItems", `@minItems(2) prop: string[]`, `#["a", "b"]`],
    ["@maxItems", `@maxItems(1) prop: string[]`, `#["a"]`],
    ["null on a nullable property", `@minLength(3) prop: string | null`, `null`],
  ])("%s", async (_, prop, value) => {
    expectDiagnosticEmpty(
      await Tester.diagnose(`
        model Test { ${prop}; }
        const test: Test = #{ prop: ${value} };
      `),
    );
  });
});

describe("finds the constraint wherever the property is", () => {
  it.each([
    ["nested object", `model Test { inner: Foo; }`, `#{ inner: #{ prop: "abcd" } }`],
    ["array item", `model Test { items: Foo[]; }`, `#{ items: #[#{ prop: "abcd" }] }`],
    ["record value", `model Test { ...Record<Foo>; }`, `#{ key: #{ prop: "abcd" } }`],
    ["inherited property", `model Test extends Foo {}`, `#{ prop: "abcd" }`],
    ["spread property", `model Test { ...Foo; }`, `#{ prop: "abcd" }`],
    ["model is", `model Test is Foo;`, `#{ prop: "abcd" }`],
    ["template instance", `model Test is Tpl<string>;`, `#{ prop: "abcd" }`],
  ])("%s", async (_, model, value) => {
    const diagnostics = await Tester.diagnose(`
      model Foo { @maxLength(3) prop: string; }
      model Tpl<T> { @maxLength(3) prop: T; }
      const common = #{ prop: "abcd" };
      ${model}
      const test: Test = ${value};
    `);
    expectDiagnostics(diagnostics, { code: "unassignable" });
  });

  // Reported where the const is used, same as a type mismatch.
  it("value spread from another const", async () => {
    const { diagnostics, pos } = await diagnoseUsage(`
      model Test { @maxLength(3) prop: string; }
      const common = #{ prop: "abcd" };
      const test: Test = ┆#{ ...common };
    `);
    expectDiagnostics(diagnostics, { code: "property-unassignable", pos });
  });

  it("set with an augment decorator", async () => {
    const diagnostics = await Tester.diagnose(`
      model Test { prop: string; }
      @@maxLength(Test.prop, 3);
      const test: Test = #{ prop: "abcd" };
    `);
    expectDiagnostics(diagnostics, { code: "unassignable" });
  });
});

describe("unions of models", () => {
  const models = `
    model Short { @maxLength(3) prop: string; }
    model Long { @minLength(4) prop: string; }
  `;

  it("accept a value satisfying one of the variants", async () => {
    expectDiagnosticEmpty(
      await Tester.diagnose(`
        ${models}
        const test: Short | Long = #{ prop: "abcd" };
      `),
    );
  });

  it("reject a value satisfying none of the variants", async () => {
    const diagnostics = await Tester.diagnose(`
      ${models}
      const test: Short | { @maxLength(2) prop: string } = #{ prop: "abcd" };
    `);
    expectDiagnostics(diagnostics, { code: "unassignable" });
  });
});

describe("other places taking a value", () => {
  it("@example on a model", async () => {
    const diagnostics = await Tester.diagnose(`
      @example(#{ prop: "abcd" })
      model Test { @maxLength(3) prop: string; }
    `);
    expectDiagnostics(diagnostics, { code: "unassignable" });
  });

  it("@opExample parameters", async () => {
    const diagnostics = await Tester.diagnose(`
      @opExample(#{ parameters: #{ prop: "abcd" } })
      op test(@maxLength(3) prop: string): void;
    `);
    expectDiagnostics(diagnostics, { code: "unassignable" });
  });

  it("valueof template constraint", async () => {
    const diagnostics = await Tester.diagnose(`
      model Foo { @maxLength(3) prop: string; }
      model Tpl<T extends valueof Foo> {}
      alias Test = Tpl<#{ prop: "abcd" }>;
    `);
    expectDiagnostics(diagnostics, { code: "invalid-argument" });
  });
});

it("doesn't change assignability between model types", async () => {
  expectDiagnosticEmpty(
    await Tester.diagnose(`
      model Foo { @maxLength(3) prop: string; }
      model Tpl<T extends Foo> {}
      alias Test = Tpl<{ prop: "abcd" }>;
    `),
  );
});
