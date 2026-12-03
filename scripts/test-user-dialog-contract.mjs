import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const managementSource = await readFile(
  new URL('../src/app/pages/users/UserManagementPage.tsx', import.meta.url),
  'utf8',
);
const formSource = await readFile(
  new URL('../src/app/pages/users/UserForm.tsx', import.meta.url),
  'utf8',
);
const styles = await readFile(new URL('../src/styles/foundation.css', import.meta.url), 'utf8');

assert.match(
  managementSource,
  /const openUserForm = \(item: User \| null\) => \{\s*setDetailUser\(null\);[\s\S]*?setIsAddOpen\(true\);\s*\};/,
  'Opening the user form must close the detail dialog first.',
);
assert.match(
  managementSource,
  /open=\{Boolean\(detailUser\) && !isAddOpen\}/,
  'Detail and editor dialogs must be mutually exclusive.',
);
assert.match(
  managementSource,
  /DropdownMenuItem onClick=\{\(event\) => \{ event\.stopPropagation\(\); openUserForm\(item\); \}\}/,
  'Edit actions must not bubble into the clickable user row.',
);
assert.match(
  managementSource,
  /className="userEditorDialog"/,
  'The user editor must use its responsive dialog shell.',
);
assert.match(formSource, /className="userEditorForm"/, 'The editor form must own the dialog layout.');
assert.match(formSource, /className="userEditorFormBody space-y-4"/, 'Editor fields must live in a scrollable body.');
assert.match(formSource, /className="userEditorFormActions"/, 'Editor actions must remain outside the scrolling body.');
assert.match(
  styles,
  /\.userEditorFormBody \{[\s\S]*?overflow-y: auto;/,
  'Editor fields must scroll vertically when the viewport is short.',
);
assert.match(
  styles,
  /\.userEditorDialog\.masterDataFormDialogContent \{[\s\S]*?1040px/,
  'Desktop editor must use the intended landscape width.',
);
assert.match(
  styles,
  /@media \(max-width: 760px\)[\s\S]*?\.userEditorDialog\.masterDataFormDialogContent \{[\s\S]*?100dvh/,
  'Mobile editor must stay within the dynamic viewport.',
);

console.log('User dialog contract passed.');
