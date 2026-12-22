// UI half of the Manticore Search extension: the tile, form and icon of a
// Manticore Search connection. A plain script in AMD shape, written without
// a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.manticore',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. No dbt adapter exists for Manticore, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'manticore',
      displayName: 'Manticore Search',
      aliases: ['manticoresearch', 'manticore-search'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A neutral search mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk1hbnRpY29yZSBTZWFyY2g8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMyRTVFOEMiLz48Y2lyY2xlIGN4PSIxMC41IiBjeT0iOSIgcj0iNC4yIiBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS42Ii8+PGxpbmUgeDE9IjEzLjYiIHkxPSIxMi4xIiB4Mj0iMTYuNiIgeTI9IjE1LjEiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjx0ZXh0IHg9IjEyIiB5PSIyMSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNS41IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5NUzwvdGV4dD48L3N2Zz4K';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The server running searchd. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The SQL (MySQL protocol) port: 9306 by default (9308 is HTTP, 9312 the binary API)' },
      { name: 'username', label: 'User', helperText: 'Empty unless the server has authentication switched on' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The user’s password' },
    ];

    // Shown under the form: Manticore's own SQL, to copy into the editor.
    const SEARCH_HELP = [
      'Manticore has no schemas: every table is in the one database, Manticore. A SELECT without LIMIT returns 20 rows.',
      "Full-text: SELECT id, title, WEIGHT() AS score, HIGHLIGHT() AS snippet FROM studio_demo WHERE MATCH('wireless | headphones') ORDER BY score DESC LIMIT 10",
      'Facets: SELECT * FROM studio_demo WHERE MATCH(\'wireless | headphones\') LIMIT 5 FACET brand FACET category',
      'More than 1000 rows: SELECT id, title FROM studio_demo LIMIT 5000 OPTION max_matches=5000',
    ];

    const emptyConnection = (name) => ({
      type: 'manticore',
      host: 'localhost',
      port: 9306,
      username: '',
      password: '',
      ssl: false,
      trustServerCertificate: false,
      name: name || '',
    });

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed. No dbt or Rosetta fields: there is no profile.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    // There is no database field: Manticore has one database.
    const normalize = (form) => {
      const out = {
        ...form,
        type: 'manticore',
        host: String(form.host || '').trim(),
        port: Number(form.port) || 9306,
        username: String(form.username || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
      };
      delete out.database;
      return out;
    };

    // One table of the list as the form shows it: name and kind.
    const tableLabel = (item) => (item.kind ? `${item.name} (${item.kind})` : item.name);

    // Set by activate: how the form asks the main half for the tables.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ManticoreForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'manticore' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [tables, setTables] = React.useState(null);
      const [listing, setListing] = React.useState(false);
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
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Manticore Search did not answer.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          return next;
        });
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
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the tables, to show what the server holds.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('manticore:list-tables', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list tables: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setTables(answer.items);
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
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Manticore Search Connection',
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
          ...SERVER_FIELDS.map(renderField),
          h(Mui.FormControlLabel, {
            key: 'ssl',
            label: 'Use TLS (the server needs an SSL certificate set up)',
            control: h(Mui.Checkbox, { checked: Boolean(form.ssl), onChange: toggle('ssl'), size: 'small' }),
          }),
          form.ssl &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(
            Mui.Box,
            { key: 'tables-row', sx: { display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' } },
            h(
              Mui.Button,
              {
                key: 'list-tables',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
              },
              listing ? 'Listing...' : 'List tables',
            ),
            tables &&
              h(
                Mui.Typography,
                { key: 'tables', variant: 'body2', sx: { flex: 1 } },
                tables.length ? tables.map(tableLabel).join(', ') : 'No tables yet.',
              ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the MySQL protocol (the driver is inside the extension). There is no dbt profile: no dbt adapter for Manticore Search exists.',
          ),
          h(
            Mui.Alert,
            { key: 'search-help', severity: 'info', icon: false },
            ...SEARCH_HELP.map((line) =>
              h(Mui.Typography, { key: line, variant: 'body2', sx: { fontFamily: /: SELECT /.test(line) ? 'monospace' : undefined } }, line),
            ),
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
            accentColor: '#2E5E8C',
            Form: ManticoreForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 9306}`,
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
      internals: { storeLogin, emptyConnection, normalize, tableLabel, SEARCH_HELP },
    };
  },
);
