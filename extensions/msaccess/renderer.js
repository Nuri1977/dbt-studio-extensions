// UI half of the Microsoft Access extension: the tile, form and icon of a
// connection to an Access database file (.accdb, .mdb). A plain script in
// AMD shape, written without a build step so the extension installs as it
// is.

window.rosettaStudio.define(
  'rosetta-studio.msaccess',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Access, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'msaccess',
      displayName: 'Microsoft Access',
      aliases: ['msaccess', 'access', 'ms-access', 'accdb', 'mdb', 'ucanaccess'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
    };

    const PICK_CHANNEL = 'msaccess:pick-file';

    // A plain mark drawn for this extension (assets/logo.svg), not Microsoft's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+TWljcm9zb2Z0IEFjY2VzcyAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjOUUzQTNBIi8+PGVsbGlwc2UgY3g9IjY0IiBjeT0iOTgiIHJ4PSIzOCIgcnk9IjgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLW9wYWNpdHk9IjAuMjUiIHN0cm9rZS13aWR0aD0iNiIvPjx0ZXh0IHg9IjY0IiB5PSI4MCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNTAiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkFjPC90ZXh0Pjwvc3ZnPgo=';

    const FILE_HELP = 'The full path of the .accdb or .mdb file, such as C:\\Data\\sales.accdb or /Users/me/sales.accdb';

    const ADVANCED_FIELDS = [
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'heapMb',
        label: 'Java memory (MB)',
        helperText: 'Optional: the most memory the helper may use, 128 to 65536. Empty: 1024. Raise it for a big file',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is ended. Empty or 0: none',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'msaccess',
      name: name || '',
      file: '',
      password: '',
      readOnly: false,
      create: false,
      diskMirror: false,
      javaPath: '',
      heapMb: '',
      queryTimeout: '',
    });

    const wholeOrEmpty = (value) => {
      const number = Number(value);
      return String(value == null ? '' : value).trim() !== '' && Number.isInteger(number) && number > 0 ? number : '';
    };

    // What is saved: trimmed text, numbers as numbers, ticks as true/false.
    // The password is kept as typed (spaces may be part of it).
    const normalize = (form) => ({
      ...form,
      type: 'msaccess',
      file: String(form.file || '').trim(),
      password: form.password == null ? '' : String(form.password),
      readOnly: form.readOnly === true,
      create: form.create === true,
      diskMirror: form.diskMirror === true,
      javaPath: String(form.javaPath || '').trim(),
      heapMb: wholeOrEmpty(form.heapMb),
      queryTimeout: wholeOrEmpty(form.queryTimeout),
    });

    // Puts the database password in Studio's keystore
    // (db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed. Access files have no user names.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const text = conn.password == null ? '' : String(conn.password);
      if (text && secure.setDatabasePassword) await secure.setDatabasePassword(text, conn.name);
      else if (!text && secure.deleteDatabasePassword) await secure.deleteDatabasePassword(conn.name);
    };

    // The file's name, and "(read-only)" when it is opened so.
    const listDetails = (conn) => {
      const file = String(conn.file || '');
      const base = file.split(/[\\/]/).filter(Boolean).pop() || file;
      return conn.readOnly ? `${base} (read-only)` : base;
    };

    // Set by activate: how the form asks the main half for a file.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const AccessForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'msaccess' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected: the file opens.' } : { severity: 'error', text: 'The file did not open.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the password: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half to show the open-file dialog.
      const browse = async () => {
        if (!ipc) return;
        try {
          const answer = await ipc.invoke(PICK_CHANNEL, form.file);
          if (answer && answer.ok) change('file', answer.path);
          else if (answer && answer.error) setStatus({ severity: 'error', text: `Could not pick a file: ${answer.error}` });
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not pick a file: ${(error && error.message) || error}` });
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const tick = (field, label) =>
        h(Mui.FormControlLabel, {
          key: field,
          label,
          control: h(Mui.Checkbox, { checked: form[field] === true, onChange: set(field), size: 'small' }),
        });

      const required = Boolean(String(form.file || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Microsoft Access Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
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
            { key: 'file-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.TextField, {
              key: 'file',
              label: 'File',
              value: form.file || '',
              onChange: set('file'),
              size: 'small',
              required: true,
              sx: { flex: 1 },
              helperText: FILE_HELP,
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
          renderField({
            name: 'password',
            label: 'Password',
            type: 'password',
            helperText: 'Only for a file protected by a database password. Empty: none',
          }),
          tick('readOnly', 'Open read-only (the file is never written)'),
          tick('create', 'Create the file if it does not exist (a new, empty database)'),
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
          ...(showAdvanced
            ? [
                ...ADVANCED_FIELDS.map(renderField),
                tick('diskMirror', 'Keep the working copy on disk (for files too big for memory)'),
              ]
            : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio reads the file with a small helper and the UCanAccess driver (both inside the extension) on your Java 11 or later, so neither Microsoft Access nor an ODBC driver is needed, on Windows, macOS or Linux. Each run opens the file anew; a change is written to the file when its statement ends. Queries are Access SQL: [brackets] around names with spaces, TOP n, #dates#. Saved select queries show as views. There is no dbt adapter for Access, so this connection has no dbt profile.',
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
            accentColor: '#9E3A3A',
            Form: AccessForm,
            listDetails,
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
      internals: { storeLogin, emptyConnection, normalize, listDetails, ADVANCED_FIELDS, PICK_CHANNEL },
    };
  },
);
