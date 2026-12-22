// UI half of the Apache DataFusion extension: the tile, form and icon of a
// DataFusion connection (a folder of data files). A plain script in AMD
// shape, written without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.datafusion',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // DataFusion, so the connection has no dbt profile.
    const descriptor = {
      type: 'datafusion',
      displayName: 'Apache DataFusion',
      aliases: ['datafusion', 'arrow-datafusion', 'apache-datafusion'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
    };

    const LIST_CHANNEL = 'datafusion:list-tables';
    const PICK_CHANNEL = 'datafusion:pick-folder';

    // A plain mark drawn for this extension (assets/logo.svg), not
    // DataFusion's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+QXBhY2hlIERhdGFGdXNpb24gKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzFGNUY4QiIvPjxwYXRoIGQ9Ik0yOCA0MCBMNjQgNjQgTTI4IDg4IEw2NCA2NCBNNjQgNjQgTDEwMCA2NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4zNSIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48Y2lyY2xlIGN4PSIyOCIgY3k9IjQwIiByPSI5IiBmaWxsPSIjRjJBNTQxIi8+PGNpcmNsZSBjeD0iMjgiIGN5PSI4OCIgcj0iOSIgZmlsbD0iI0YyQTU0MSIvPjxjaXJjbGUgY3g9IjY0IiBjeT0iNjQiIHI9IjEzIiBmaWxsPSIjZmZmZmZmIi8+PGNpcmNsZSBjeD0iMTAwIiBjeT0iNjQiIHI9IjkiIGZpbGw9IiNmZmZmZmYiLz48dGV4dCB4PSI2NCIgeT0iMTE0IiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSIyMCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+REY8L3RleHQ+PC9zdmc+Cg==';

    const SUBFOLDER_CHOICES = [
      { value: 'tables', label: 'Each subfolder is one table (a partitioned dataset)' },
      { value: 'schemas', label: 'Each subfolder is a schema; its files are its tables' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'tables',
        label: 'Tables to load',
        helperText: 'Optional, comma-separated (orders, sales.daily). Empty: every data file of the folder',
      },
      {
        name: 'csvDelimiter',
        label: 'CSV delimiter',
        helperText: 'One character; \\t for a tab. .tsv files always use a tab',
      },
      {
        name: 'initSql',
        label: 'Startup SQL',
        multiline: true,
        helperText:
          'Optional: runs before every query, for example CREATE VIEW big_orders AS SELECT * FROM orders WHERE amount > 100; or SET datafusion.execution.batch_size = 4096. Views made here show in the Data tree',
      },
      {
        name: 'pythonPath',
        label: 'Python executable',
        helperText:
          'Optional: a Python (or a virtual environment folder) with the datafusion package. Empty: your dbt install\'s Python, then python3 on PATH, whichever has it',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'datafusion',
      name: name || '',
      folder: '',
      subfolders: 'tables',
      tables: '',
      csvDelimiter: ',',
      csvHeader: true,
      initSql: '',
      pythonPath: '',
    });

    // What is saved: trimmed text, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'datafusion',
      folder: String(form.folder || '').trim(),
      subfolders: form.subfolders === 'schemas' ? 'schemas' : 'tables',
      tables: String(form.tables || '').trim(),
      csvDelimiter: form.csvDelimiter == null || form.csvDelimiter === '' ? ',' : String(form.csvDelimiter),
      csvHeader: form.csvHeader !== false,
      initSql: String(form.initSql || '').trim(),
      pythonPath: String(form.pythonPath || '').trim(),
    });

    // The last part of a folder path, for the connection list.
    const folderLabel = (folder) => {
      const text = String(folder || '').replace(/[\\/]+$/, '');
      return text.split(/[\\/]/).pop() || text;
    };

    // Set by activate: how the form asks the main half.
    let ipc = null;

    const DataFusionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'datafusion' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [found, setFound] = React.useState(null);
      const [listing, setListing] = React.useState(false);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'DataFusion did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        if (field === 'folder' || field === 'subfolders') setFound(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const toSave = () => normalize(form);

      const save = (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Electron's folder dialog, opened by the main half.
      const browse = async () => {
        if (!ipc) return;
        try {
          const answer = await ipc.invoke(PICK_CHANNEL, form.folder);
          if (answer && answer.ok) change('folder', answer.path);
          else if (answer && answer.error) setStatus({ severity: 'error', text: `Could not open the folder dialog: ${answer.error}` });
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not open the folder dialog: ${(error && error.message) || error}` });
        }
      };

      // Which tables the folder gives (no Python package needed for this).
      const listTables = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setFound(null);
            setStatus({ severity: 'error', text: `Could not list tables: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setFound(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list tables: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          required: spec.required,
          helperText: spec.helperText,
          ...(spec.multiline ? { multiline: true, minRows: 2, maxRows: 8 } : {}),
        });

      const required = Boolean(String(form.folder || '').trim());

      const foundList =
        found &&
        h(
          Mui.Alert,
          { key: 'found', severity: found.length ? 'info' : 'warning' },
          found.length
            ? `${found.length} table${found.length === 1 ? '' : 's'}: ${found
                .map((item) => `${item.name} (${item.format}${item.kind === 'folder' ? ' folder' : ''})`)
                .join(', ')}`
            : 'No Parquet, CSV, TSV, JSON, Arrow or Avro files in this folder.',
        );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache DataFusion Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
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
          h(
            Mui.Box,
            { key: 'folder-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              key: 'folder',
              label: 'Data folder',
              value: form.folder || '',
              onChange: set('folder'),
              size: 'small',
              required: true,
              sx: { flex: 1 },
              helperText: 'Each Parquet, CSV, TSV, JSON lines, Arrow or Avro file in it becomes a table named after the file',
            }),
            h(
              Mui.Button,
              {
                key: 'browse',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: browse,
                disabled: !ipc,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              'Browse...',
            ),
          ),
          h(
            Mui.TextField,
            {
              key: 'subfolders',
              select: true,
              label: 'Subfolders',
              value: form.subfolders === 'schemas' ? 'schemas' : 'tables',
              onChange: set('subfolders'),
              size: 'small',
            },
            ...SUBFOLDER_CHOICES.map((choice) => h(Mui.MenuItem, { key: choice.value, value: choice.value }, choice.label)),
          ),
          h(Mui.FormControlLabel, {
            key: 'csvHeader',
            label: 'CSV files have a header row',
            control: h(Mui.Checkbox, { checked: form.csvHeader !== false, onChange: set('csvHeader'), size: 'small' }),
          }),
          h(
            Mui.Button,
            {
              key: 'list-tables',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listTables,
              disabled: !ipc || listing || !required,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List tables',
          ),
          foundList,
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? ADVANCED_FIELDS.map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'DataFusion runs inside Studio\'s computer, not on a server: each query starts a Python with DataFusion\'s package (install it once with pip install datafusion) and reads the files where they are; nothing is copied or changed. Queries are DataFusion SQL (close to PostgreSQL, LIMIT n). Stop ends the query at once. There is no maintained dbt adapter for DataFusion, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#1F5F8B',
            Form: DataFusionForm,
            listDetails: (conn) => `${folderLabel(conn.folder)}${conn.subfolders === 'schemas' ? ' (subfolders as schemas)' : ''}`,
            // No dbt profile and no Rosetta: nothing is set before a dbt or
            // Rosetta command.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { emptyConnection, normalize, folderLabel, ADVANCED_FIELDS, SUBFOLDER_CHOICES, DataFusionForm },
    };
  },
);
