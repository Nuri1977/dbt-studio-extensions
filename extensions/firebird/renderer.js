// UI half of the Firebird extension: the tile, form and icon of a Firebird
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.firebird',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'firebird',
      displayName: 'Firebird',
      aliases: ['firebirdsql', 'interbase'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'fetch' } },
    };

    // A plain tile with the letters FB (assets/logo.svg), not the Firebird
    // project's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgNjQgNjQiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHRpdGxlPkZpcmViaXJkPC90aXRsZT48cmVjdCB4PSIyIiB5PSIyIiB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHJ4PSIxMCIgZmlsbD0iI0MyNDEwQyIvPjx0ZXh0IHg9IjMyIiB5PSI0MiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjYiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPkZCPC90ZXh0Pjwvc3ZnPgo=';

    const DEFAULT_PORT = 3050;
    const DEFAULT_CHARSET = 'UTF8';
    // The character sets the bundled driver can encode and decode (the same
    // list as CHARSETS in main.js).
    const CHARSETS = [
      'UTF8', 'NONE', 'WIN1250', 'WIN1251', 'WIN1252', 'WIN1253', 'WIN1254', 'WIN1255', 'WIN1256', 'WIN1257', 'WIN1258',
      'ISO8859_1', 'ISO8859_2', 'ISO8859_3', 'ISO8859_4', 'ISO8859_5', 'ISO8859_6', 'ISO8859_7', 'ISO8859_8', 'ISO8859_9',
      'ISO8859_13', 'KOI8R', 'KOI8U', 'DOS737', 'DOS775', 'DOS858', 'DOS862', 'DOS864', 'DOS866', 'DOS869',
      'GB18030', 'GBK', 'CP943C', 'TIS620',
    ];

    const FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "The Firebird server. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "Firebird's default port is 3050"},
      {"name": "database", "label": "Database", "required": true, "helperText": "The file path on the server (/var/lib/firebird/data/studio.fdb, C:/data/studio.fdb) or an alias from the server's databases.conf"},
      {"name": "username", "label": "User", "required": true, "helperText": "SYSDBA, or a user made with CREATE USER"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password"},
      {"name": "role", "label": "Role", "helperText": "Optional: an SQL role to connect with"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "firebird",
            "host": "",
            "port": 3050,
            "database": "",
            "username": "SYSDBA",
            "password": "",
            "role": "",
            "charset": "UTF8"
      },
      name: name || '',
    });

    // The database's file name without folder and extension, or the alias:
    // dbt-firebird's database label, and what Rosetta's main.conf names.
    const databaseLabel = (conn) => {
      const database = String(conn.database || '').trim();
      const base = database.split(/[\\/]/).pop() || database;
      return base.replace(/\.(fdb|gdb|ib)$/i, '');
    };

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. Firebird has no schemas, so the
    // schema field stays empty.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: databaseLabel(conn), schema: '' };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'firebird',
      host: String(form.host || '').trim(),
      port: Number(form.port) || DEFAULT_PORT,
      database: String(form.database || '').trim(),
      username: String(form.username || '').trim(),
      role: String(form.role || '').trim(),
      charset: String(form.charset || '').trim().toUpperCase() || DEFAULT_CHARSET,
    });

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FirebirdForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "firebird" ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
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
              : { severity: 'error', text: 'Firebird did not answer.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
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

      const required = FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const charset = String(form.charset || DEFAULT_CHARSET).toUpperCase();
      const charsetChoices = CHARSETS.includes(charset) ? CHARSETS : [charset, ...CHARSETS];

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Firebird Connection',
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
          ...FIELDS.map(renderField),
          h(
            Mui.TextField,
            {
              key: 'charset',
              select: true,
              label: 'Character set',
              value: charset,
              onChange: set('charset'),
              size: 'small',
              helperText: 'The connection character set; UTF8 for new databases, WIN1252 or ISO8859_1 for many older ones',
            },
            ...charsetChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the node-firebird driver is inside the extension; no Firebird client is needed). Firebird has no schemas: tables and views show under "default". dbt also needs the dbt-firebird adapter (Settings > dbt Core) and the Firebird client library (fbclient) on this computer.',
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
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#C2410C',
            Form: FirebirdForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${databaseLabel(conn)}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => (field === 'dbname' ? databaseLabel(conn) : ''),
          },
        });
      },
      deactivate() {},
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, databaseLabel, CHARSETS },
    };
  },
);
