// Writes src/particles/webgpu/shaders/layouts.ts from the WGSL structs the CPU writes.
//   node scripts/genLayouts.ts           regenerate
//   node scripts/genLayouts.ts --check   fail if the file is out of date

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { WgslReflect } from 'wgsl_reflect';

const SHADERS_DIR = join(import.meta.dirname, '../src/particles/webgpu/shaders');
const OUTPUT_FILE = join(SHADERS_DIR, 'layouts.ts');

/** Structs the CPU writes or sizes buffers by; every behaviors/<name>.wgsl adds its <Name>Params. */
const CPU_WRITTEN_STRUCTS = ['Motion', 'Look', 'Ctrl', 'Troupe', 'Target', 'Figure', 'Frame', 'Op', 'Job', 'Lloyd', 'FieldGrid', 'View'];

// ----- Reading the WGSL -----

type ScalarType = 'f32' | 'u32' | 'i32';
type FieldLayout = { name: string; offset: number; scalarType: ScalarType; scalarCount: number; isArray: boolean };
type StructLayout = { name: string; size: number; fields: FieldLayout[] };

const DATAVIEW_SETTERS: Record<ScalarType, string> = { f32: 'setFloat32', u32: 'setUint32', i32: 'setInt32' };

/** f32, u32, i32 and their vec2/3/4, spelled either way (`vec2f` or `vec2<f32>`). */
function parseFieldType(typeName: string, elementTypeName?: string): { scalarType: ScalarType; scalarCount: number } | undefined {
  if (typeName === 'f32' || typeName === 'u32' || typeName === 'i32') return { scalarType: typeName, scalarCount: 1 };

  const shortVector = /^vec([234])([fui])$/.exec(typeName);
  if (shortVector) return { scalarType: `${shortVector[2]}32` as ScalarType, scalarCount: Number(shortVector[1]) };

  const longVector = /^vec([234])$/.exec(typeName);
  if (longVector && elementTypeName) {
    const elementType = parseFieldType(elementTypeName);
    if (elementType?.scalarCount === 1) return { scalarType: elementType.scalarType, scalarCount: Number(longVector[1]) };
  }

  return undefined;
}

function listWgslFiles(): string[] {
  return readdirSync(SHADERS_DIR, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.wgsl'))
    .sort();
}

// The parser evaluates whole modules and trips on some constants, so it is given the struct declarations alone.
function extractStructLayouts(structNames: string[]): StructLayout[] {
  const structDeclarations = listWgslFiles()
    .map((path) => readFileSync(join(SHADERS_DIR, path), 'utf8'))
    .flatMap((source) => source.match(/^struct\s+\w+\s*\{[^}]*\}/gm) ?? []);

  const declarationsPerName = new Map<string, number>();
  for (const declaration of structDeclarations) {
    const name = /^struct\s+(\w+)/.exec(declaration)![1];
    declarationsPerName.set(name, (declarationsPerName.get(name) ?? 0) + 1);
  }

  const reflectedStructs = new WgslReflect(structDeclarations.join('\n')).structs;

  return structNames.map((structName) => {
    const declarationCount = declarationsPerName.get(structName) ?? 0;
    if (declarationCount !== 1) {
      throw new Error(`expected one WGSL struct named ${structName}, found ${declarationCount}`);
    }

    const reflected = reflectedStructs.find((struct) => struct.name === structName)!;
    const fields = reflected.members
      .filter((member) => !member.name.startsWith('_'))
      .map((member): FieldLayout => {
        const isArray = member.type.isArray;
        const elementType = isArray ? member.type.format! : member.type;
        const fieldType = parseFieldType(elementType.name, elementType.format?.name);

        if (!fieldType) throw new Error(`${structName}.${member.name}: unsupported type ${elementType.name}`);
        if (isArray && member.type.stride !== fieldType.scalarCount * 4) {
          throw new Error(`${structName}.${member.name}: array elements are padded, which the generated code doesn't handle`);
        }

        return {
          name: member.name,
          offset: member.offset,
          scalarType: fieldType.scalarType,
          scalarCount: isArray ? fieldType.scalarCount * member.type.count : fieldType.scalarCount,
          isArray,
        };
      });

    return { name: structName, size: reflected.size, fields };
  });
}

function listBehaviorParamsStructs(): { behaviorName: string; structName: string }[] {
  return listWgslFiles()
    .filter((path) => path.startsWith('behaviors/'))
    .map((path) => {
      const behaviorName = basename(path, '.wgsl');
      return { behaviorName, structName: `${behaviorName[0].toUpperCase()}${behaviorName.slice(1)}Params` };
    });
}

// ----- Writing the TypeScript -----

const toConstantName = (structName: string) => structName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();

function emitStructLayout(layout: StructLayout): string {
  const writtenFields = layout.fields.filter((field) => !field.isArray);
  const tupleType = (length: number) => `readonly [${Array(length).fill('number').join(', ')}]`;

  const typeLines = writtenFields.map((field) => `  ${field.name}: ${field.scalarCount === 1 ? 'number' : tupleType(field.scalarCount)};`);
  const offsetLines = layout.fields.map((field) => `    ${field.name}: ${field.offset},`);
  const setterLines = writtenFields.flatMap((field) => Array.from({ length: field.scalarCount }, (_, i) => {
    const value = field.scalarCount === 1 ? `values.${field.name}` : `values.${field.name}[${i}]`;
    return `  view.${DATAVIEW_SETTERS[field.scalarType]}(byteOffset + ${field.offset + i * 4}, ${value}, true);`;
  }));

  return [
    `export type ${layout.name} = {`,
    ...typeLines,
    `};`,
    ``,
    `export const ${toConstantName(layout.name)} = {`,
    `  size: ${layout.size},`,
    `  offsets: {`,
    ...offsetLines,
    `  },`,
    `} as const;`,
    ``,
    `export function write${layout.name}(view: DataView, byteOffset: number, values: ${layout.name}): void {`,
    ...setterLines,
    `}`,
  ].join('\n');
}

function generateLayoutsFile(): string {
  const behaviorParamsStructs = listBehaviorParamsStructs();
  const structLayouts = extractStructLayouts([...CPU_WRITTEN_STRUCTS, ...behaviorParamsStructs.map(({ structName }) => structName)]);

  const troupeLayout = structLayouts.find((layout) => layout.name === 'Troupe')!;
  const paramsBlockSize = troupeLayout.size - troupeLayout.fields.find((field) => field.name === 'params')!.offset;
  for (const layout of structLayouts.filter((layout) => layout.name.endsWith('Params'))) {
    if (layout.size > paramsBlockSize) {
      throw new Error(`${layout.name} is ${layout.size} bytes; a troupe row has room for ${paramsBlockSize}`);
    }
  }

  return [
    `// Generated by scripts/genLayouts.ts from the WGSL structs. Do not edit; run \`npm run layouts\`.`,
    `// Array fields are listed in offsets but left out of the write functions.`,
    ``,
    structLayouts.map(emitStructLayout).join('\n\n'),
    ``,
    `/** Each behavior's params writer, by its file name in shaders/behaviors/. */`,
    `export const writeParams = {`,
    ...behaviorParamsStructs.map(({ behaviorName, structName }) => `  ${behaviorName}: write${structName},`),
    `} as const;`,
    ``,
  ].join('\n');
}

// ----- Main -----

function readFileIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

const generatedCode = generateLayoutsFile();
const committedCode = readFileIfExists(OUTPUT_FILE);

if (process.argv.includes('--check')) {
  if (committedCode !== generatedCode) {
    console.error('src/particles/webgpu/shaders/layouts.ts is out of date with the WGSL; run `npm run layouts`');
    process.exit(1);
  }
} else if (committedCode !== generatedCode) {
  writeFileSync(OUTPUT_FILE, generatedCode);
  console.log('wrote src/particles/webgpu/shaders/layouts.ts');
}
