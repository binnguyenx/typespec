import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import type { JSONSchemaEmitterOptions } from "../src/lib.js";
import { emitSchema } from "./utils.js";

const models = `
  model Cat { name: string; meow: boolean; }
  model Dog { name: string; bark: boolean; }
`;

/** Emit the schemas and return the `Pet` one along with a function validating data against it. */
async function emitPet(code: string, options: JSONSchemaEmitterOptions = {}) {
  const schemas = await emitSchema(code, options);
  const ajv = new Ajv2020({ schemas: Object.values(schemas), strict: false });
  return {
    schema: schemas["Pet.json"],
    schemas,
    isValid: (data: unknown) => ajv.validate("Pet.json", data),
  };
}

describe("object envelope", () => {
  it("wraps each variant in an envelope", async () => {
    const { schema, isValid } = await emitPet(`
      @discriminated union Pet { cat: Cat, dog: Dog }
      ${models}
    `);

    expect(schema.anyOf).toBeUndefined();
    expect(schema.oneOf).toEqual([
      {
        type: "object",
        properties: { kind: { type: "string", const: "cat" }, value: { $ref: "Cat.json" } },
        required: ["kind", "value"],
      },
      {
        type: "object",
        properties: { kind: { type: "string", const: "dog" }, value: { $ref: "Dog.json" } },
        required: ["kind", "value"],
      },
    ]);
    expect(isValid({ kind: "cat", value: { name: "Whiskers", meow: true } })).toBe(true);
    expect(isValid({ kind: "dog", value: { name: "Whiskers", meow: true } })).toBe(false);
    expect(isValid({ name: "Whiskers", meow: true })).toBe(false);
  });

  it("uses custom property names", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ discriminatorPropertyName: "dataKind", envelopePropertyName: "data" })
      union Pet { cat: Cat, dog: Dog }
      ${models}
    `);

    expect(isValid({ dataKind: "dog", data: { name: "Rex", bark: true } })).toBe(true);
    expect(isValid({ kind: "dog", value: { name: "Rex", bark: true } })).toBe(false);
  });

  it("supports variants that are not models", async () => {
    const { isValid } = await emitPet(`
      @discriminated union Pet { name: string, age: int32 }
    `);

    expect(isValid({ kind: "name", value: "Rex" })).toBe(true);
    expect(isValid({ kind: "age", value: "Rex" })).toBe(false);
  });

  it("seals the envelope with seal-object-schemas", async () => {
    const { isValid } = await emitPet(
      `
      @discriminated union Pet { cat: Cat, dog: Dog }
      ${models}
      `,
      { "seal-object-schemas": true },
    );

    expect(isValid({ kind: "cat", value: { name: "Whiskers", meow: true } })).toBe(true);
    expect(isValid({ kind: "cat", value: { name: "Whiskers", meow: true }, extra: 1 })).toBe(false);
  });
});

describe("no envelope", () => {
  it("adds the discriminator next to the variant reference", async () => {
    const { schema, schemas, isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      ${models}
    `);

    expect(schema.oneOf).toEqual([
      {
        $ref: "Cat.json",
        properties: { kind: { type: "string", const: "cat" } },
        required: ["kind"],
      },
      {
        $ref: "Dog.json",
        properties: { kind: { type: "string", const: "dog" } },
        required: ["kind"],
      },
    ]);
    expect(schemas["Cat.json"].properties.kind).toBeUndefined();
    expect(isValid({ kind: "cat", name: "Whiskers", meow: true })).toBe(true);
    expect(isValid({ kind: "dog", name: "Whiskers", meow: true })).toBe(false);
    expect(isValid({ name: "Whiskers", meow: true })).toBe(false);
  });

  it("only references variants already defining the discriminator", async () => {
    const { schema } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      model Cat { kind: "cat"; meow: boolean; }
      model Animal { kind: "dog" }
      model Dog extends Animal { bark: boolean; }
    `);

    expect(schema.oneOf).toEqual([{ $ref: "Cat.json" }, { $ref: "Dog.json" }]);
  });

  it("requires a discriminator the variant defines as optional", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      model Cat { kind?: "cat"; name: string; }
      model Dog { kind?: "dog"; name: string; }
    `);

    expect(isValid({ kind: "cat", name: "Whiskers" })).toBe(true);
    expect(isValid({ name: "Whiskers" })).toBe(false);
  });

  it("allows the discriminator on sealed variants", async () => {
    const { isValid } = await emitPet(
      `
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      ${models}
      `,
      { "seal-object-schemas": true },
    );

    expect(isValid({ kind: "cat", name: "Whiskers", meow: true })).toBe(true);
    expect(isValid({ kind: "cat", name: "Whiskers", meow: true, extra: 1 })).toBe(false);
  });

  it("allows the discriminator on variants with typed additional properties", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      model Base { ...Record<int32>; }
      model Cat extends Base { lives: int32; }
      model Dog { bark: boolean; }
    `);

    expect(isValid({ kind: "cat", lives: 9, age: 3 })).toBe(true);
    expect(isValid({ kind: "cat", lives: 9, age: "three" })).toBe(false);
  });

  it("uses the default variant only for unknown discriminator values", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog, Other }
      model Other { name: string; }
      ${models}
    `);

    expect(isValid({ kind: "cat", name: "Whiskers", meow: true })).toBe(true);
    expect(isValid({ kind: "bird", name: "Tweety" })).toBe(true);
    expect(isValid({ name: "Tweety" })).toBe(true);
    // A known discriminator must match its own variant and not fallback to the default one.
    expect(isValid({ kind: "cat", name: "Whiskers" })).toBe(false);
  });

  it("keeps the properties of model expression variants", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" })
      union Pet { cat: { name: string }, dog: { bark: boolean } }
    `);

    expect(isValid({ kind: "cat", name: "Whiskers" })).toBe(true);
    expect(isValid({ kind: "cat" })).toBe(false);
    expect(isValid({ kind: "cat", name: 1 })).toBe(false);
  });

  it("supports variants referencing the union", async () => {
    const { isValid } = await emitPet(`
      @discriminated(#{ envelope: "none" }) union Pet { cat: Cat, dog: Dog }
      model Cat { friend?: Pet; }
      model Dog { bark: boolean; }
    `);

    expect(isValid({ kind: "cat", friend: { kind: "dog", bark: true } })).toBe(true);
    expect(isValid({ kind: "cat", friend: { bark: true } })).toBe(false);
  });
});

it("keeps documentation of the union and its variants", async () => {
  const { schema } = await emitPet(`
    /** A pet */
    @discriminated union Pet {
      /** A cat */ cat: Cat,
      dog: Dog,
    }
    ${models}
  `);

  expect(schema.description).toBe("A pet");
  expect(schema.oneOf[0].description).toBe("A cat");
});
