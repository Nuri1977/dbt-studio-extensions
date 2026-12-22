// UI half of the Opteryx extension: the tile, form and icon of an Opteryx
// connection (a folder of data files queried in place). A plain script in
// AMD shape, written without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.opteryx',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt profile: the dbt adapter
    // for Opteryx works with the hosted service, not with a local folder.
    const descriptor = {
      type: 'opteryx',
      displayName: 'Opteryx',
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
    };

    // A plain mark drawn for this extension (assets/logo.svg), not Opteryx's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+T3B0ZXJ5eCAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMkQzRTdBIi8+PHBhdGggZD0iTTI4IDM2IEg2MiBNMjggNTAgSDUyIE0yOCA2NCBINTgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLW9wYWNpdHk9IjAuMzUiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PGNpcmNsZSBjeD0iODAiIGN5PSI3NCIgcj0iMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSI5Ii8+PHBhdGggZD0iTTk1IDg5IEwxMDggMTAyIiBmaWxsPSJub25lIiBzdHJva2U9IiNGMkI1NDQiIHN0cm9rZS13aWR0aD0iMTAiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwvc3ZnPgo=';

    const NAME_RULE = /^[A-Za-z_][A-Za-z0-9_]*$/;

    // The fields of the form, in order. `advanced` ones are under a fold.
    const FIELDS = [
      {
        name: 'dataPath',
        label: 'Data folder',
        required: true,
        helperText: 'A folder of Parquet, CSV, TSV, JSONL, Avro, ORC, Arrow or Excel files; each file is a table',
      },
      { name: 'showSamples', label: 'Show the sample datasets ($planets, $satellites, $astronauts, $missions)', checkbox: true },
      {
        name: 'schemaName',
        label: 'Schema name for the folder',
        helperText: 'The files are tables of this schema in the Data tree and in SQL (data.customers). Default: data',
        advanced: true,
      },
      {
        name: 'pythonPath',
        label: 'Python executable',
        helperText: 'A Python 3.10+ with the opteryx package. Empty: the Python of your dbt install, then python3 on PATH',
        advanced: true,
      },
    ];

    const EMPTY = { dataPath: '', showSamples: true, schemaName: '', pythonPath: '' };

    // The connection as it is saved: trimmed text, the checkbox as true/false.
    const toSave = (form) => ({
      ...form,
      type: descriptor.type,
      dataPath: String(form.dataPath || '').trim(),
      schemaName: String(form.schemaName || '').trim(),
      pythonPath: String(form.pythonPath || '').trim(),
      showSamples: form.showSamples !== false,
    });

    // A message for a field the bridge would refuse, or null.
    const problemOf = (form) => {
      if (!String(form.dataPath || '').trim()) return 'Data folder is required';
      const schema = String(form.schemaName || '').trim();
      if (schema && !NAME_RULE.test(schema)) {
        return 'Schema name must be letters, digits and underscores, starting with a letter';
      }
      if (schema.toLowerCase() === 'samples') {
        return 'The schema name "samples" is kept for the sample datasets';
      }
      return null;
    };

    const OpteryxForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        type: descriptor.type,
        ...EMPTY,
        ...(saved && saved.type === descriptor.type ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);

      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Opteryx did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: inputType === 'checkbox' ? checked : value }));
      };

      const save = (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const problem = problemOf(form);
        if (problem) {
          setStatus({ severity: 'error', text: problem });
          return;
        }
        const toStore = toSave(form);
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      const renderField = (spec) => {
        if (spec.checkbox) {
          return h(Mui.FormControlLabel, {
            key: spec.name,
            label: spec.label,
            control: h(Mui.Checkbox, { checked: form[spec.name] !== false, onChange: set(spec.name) }),
          });
        }
        return h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          required: spec.required,
          helperText: spec.helperText,
        });
      };

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Opteryx Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          { component: 'form', onSubmit: save, sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          ...FIELDS.filter((spec) => !spec.advanced).map(renderField),
          h(
            Mui.Button,
            { key: 'advanced-toggle', type: 'button', size: 'small', onClick: () => setShowAdvanced((open) => !open), sx: { alignSelf: 'flex-start' } },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? FIELDS.filter((spec) => spec.advanced).map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'engine-note', severity: 'info' },
            'Opteryx runs in Python on this computer and reads the files where they are; nothing is copied or changed. ' +
              'The Python it runs with needs the opteryx package: python -m pip install opteryx',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => {
                const problem = problemOf(form);
                if (problem) setStatus({ severity: 'error', text: problem });
                else test(toSave(form));
              },
              disabled: isTesting || !String(form.dataPath || '').trim(),
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    const listDetails = (conn) =>
      `${conn.dataPath || ''}${conn.schemaName ? ` (${conn.schemaName})` : ''}`;

    return {
      // For the tests.
      internals: { descriptor, toSave, problemOf, listDetails, FIELDS },
      activate(api) {
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#2D3E7A',
            Form: OpteryxForm,
            listDetails,
            envFields: [],
          },
        });
      },
    };
  },
);
