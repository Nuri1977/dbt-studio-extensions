// UI half of the Babelfish extension: the tile, form and icon of a
// Babelfish for PostgreSQL connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.babelfish',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'babelfish',
      displayName: 'Babelfish for PostgreSQL',
      aliases: ['babelfishpg', 'aurora-babelfish'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
      lineageDialect: 'postgres',
    };

    // A plain mark (no product logo): initials on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMGU3Yzg2Ii8+PHBhdGggZD0iTTIyIDcwIFE0NCA0OCA2NiA3MCBUMTEwIDcwIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS1vcGFjaXR5PSIwLjM1IiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjx0ZXh0IHg9IjY0IiB5PSI4MCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNTAiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkJmPC90ZXh0Pjwvc3ZnPgo=';

    const SYSTEM_DATABASES = ['master', 'tempdb', 'msdb'];

    // Babelfish's naming rule (as in main.js): the PostgreSQL schema of a
    // T-SQL database and schema. "List schemas" replaces it with the
    // server's own map.
    const mappedSchema = (database, schema, mode) => {
      const db = String(database || 'master').toLowerCase();
      const sch = String(schema || 'dbo').toLowerCase();
      if (mode !== 'multi-db' && !SYSTEM_DATABASES.includes(db)) return sch;
      return `${db}_${sch}`;
    };

    const LANGUAGE_OPTIONS = [
      { value: 'tsql', label: 'T-SQL (TDS port)' },
      { value: 'postgres', label: 'PostgreSQL (PostgreSQL port)' },
    ];

    const MODE_OPTIONS = [
      { value: 'single-db', label: 'single-db (demo.dbo is dbo)' },
      { value: 'multi-db', label: 'multi-db (demo.dbo is demo_dbo)' },
    ];

    const SSL_OPTIONS = [
      { value: 'disable', label: 'disable (no TLS)' },
      { value: 'require', label: 'require (encrypted, certificate not checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked)' },
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
    ];

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Babelfish server (Aurora: the cluster endpoint). Docker: localhost' },
      { name: 'port', label: 'TDS port', helperText: '1433 by default: T-SQL, the SQL Editor and Notebooks' },
      { name: 'pgPort', label: 'PostgreSQL port', helperText: '5432 by default: dbt, PostgreSQL queries and Stop' },
      { name: 'username', label: 'User', required: true, helperText: 'A login that works on both ports (the Docker image: babelfish_user)' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The same password on both ports' },
    ];

    const emptyConnection = (name) => ({
      type: 'babelfish',
      host: 'localhost',
      port: 1433,
      pgPort: 5432,
      database: 'master',
      schema: 'dbo',
      username: 'babelfish_user',
      password: '',
      pgDatabase: 'babelfish_db',
      language: 'tsql',
      encrypt: false,
      trustServerCertificate: true,
      sslmode: 'disable',
      migrationMode: 'single-db',
      pgSchema: '',
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>). An empty value is removed.
    // dbname and schema are the PostgreSQL side, where dbt runs.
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
        const fields = { dbname: conn.pgDatabase, schema: conn.pgSchema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in,
    // and the PostgreSQL schema always set (from the server's map or the
    // naming rule).
    const normalize = (form) => {
      const database = String(form.database || '').trim() || 'master';
      const schema = String(form.schema || '').trim() || 'dbo';
      const migrationMode = form.migrationMode === 'multi-db' ? 'multi-db' : 'single-db';
      return {
        ...form,
        type: 'babelfish',
        host: String(form.host || '').trim(),
        port: Number(form.port) || 1433,
        pgPort: Number(form.pgPort) || 5432,
        database,
        schema,
        username: String(form.username || '').trim(),
        pgDatabase: String(form.pgDatabase || '').trim() || 'babelfish_db',
        language: form.language === 'postgres' ? 'postgres' : 'tsql',
        encrypt: form.encrypt === true,
        trustServerCertificate: form.trustServerCertificate !== false,
        sslmode: form.sslmode || 'disable',
        migrationMode,
        pgSchema: String(form.pgSchema || '').trim() || mappedSchema(database, schema, migrationMode),
      };
    };

    // The line "Check server" shows.
    const describeInfo = (info) => {
      const parts = [];
      if (info && info.tds && info.tds.ok) {
        parts.push(`TDS: Babelfish ${info.tds.babelfishVersion} (SQL Server ${info.tds.productVersion}), ${info.tds.migrationMode} mode, database ${info.tds.database}.`);
      } else {
        parts.push(`TDS port: ${(info && info.tds && info.tds.error) || 'no answer'}.`);
      }
      if (info && info.postgres && info.postgres.ok) {
        parts.push(
          `PostgreSQL ${info.postgres.version}: database ${info.postgres.database}, schema ${info.postgres.schema}${info.postgres.schemaExists ? '' : ' (not there yet)'}.`,
        );
      } else {
        parts.push(`PostgreSQL port: ${(info && info.postgres && info.postgres.error) || 'no answer'} (dbt and PostgreSQL queries need it).`);
      }
      const ok = Boolean(info && info.tds && info.tds.ok && info.postgres && info.postgres.ok);
      return { severity: ok ? 'success' : info && info.tds && info.tds.ok ? 'warning' : 'error', text: parts.join(' ') };
    };

    let ipc = null;

    const BabelfishForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'babelfish' ? saved : {}),
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [databases, setDatabases] = React.useState([]);
      const [schemas, setSchemas] = React.useState([]);
      const [busy, setBusy] = React.useState('');
      const [isStoring, setIsStoring] = React.useState(false);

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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Babelfish did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      // A change of database or schema drops the saved PostgreSQL schema,
      // so the naming rule (or the next "List schemas") sets it again.
      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          if (field === 'database') {
            next.pgSchema = '';
            setSchemas([]);
          }
          if (field === 'schema') {
            const picked = schemas.find((item) => item.name === value);
            next.pgSchema = picked ? picked.pgSchema : '';
          }
          if (field === 'migrationMode') next.pgSchema = '';
          return next;
        });
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: checked }));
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
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      const ask = async (channel, label, onAnswer) => {
        if (!ipc) return;
        setBusy(channel);
        setStatus(null);
        try {
          const answer = await ipc.invoke(channel, toSave());
          if (!answer || !answer.ok) setStatus({ severity: 'error', text: `${label}: ${(answer && answer.error) || 'no answer'}` });
          else onAnswer(answer);
        } catch (error) {
          setStatus({ severity: 'error', text: `${label}: ${(error && error.message) || error}` });
        } finally {
          setBusy('');
        }
      };

      const listDatabases = () => ask('babelfish:list-databases', 'Could not list databases', (answer) => setDatabases(answer.items));
      const listSchemas = () =>
        ask('babelfish:list-schemas', 'Could not list schemas', (answer) => {
          setSchemas(answer.items);
          setForm((previous) => {
            const picked = answer.items.find((item) => item.name === (previous.schema || 'dbo'));
            return {
              ...previous,
              migrationMode: answer.migrationMode || previous.migrationMode,
              pgSchema: picked ? picked.pgSchema : previous.pgSchema,
            };
          });
        });
      const checkServer = () =>
        ask('babelfish:server-info', 'Could not check the server', (answer) => {
          if (answer.tds && answer.tds.ok && answer.tds.migrationMode) {
            setForm((previous) =>
              previous.migrationMode === answer.tds.migrationMode
                ? previous
                : { ...previous, migrationMode: answer.tds.migrationMode, pgSchema: '' },
            );
          }
          setStatus(describeInfo(answer));
        });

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

      const select = (name, label, options, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value: form[name] || options[0].value, onChange: set(name), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      // A text field, or a picker once the server listed the choices.
      const picker = (name, label, items, helperText, button, onClick, channel) => {
        const current = form[name] || '';
        const values = items.map((item) => (typeof item === 'string' ? { value: item, label: item } : { value: item.name, label: item.label }));
        const all = values.some((item) => item.value === current) || !current ? values : [{ value: current, label: current }, ...values];
        return h(
          Mui.Box,
          { key: `${name}-row`, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
          all.length
            ? h(
                Mui.TextField,
                { key: name, select: true, label, value: current, onChange: set(name), size: 'small', sx: { flex: 1 }, helperText },
                ...all.map((item) => h(Mui.MenuItem, { key: item.value, value: item.value }, item.label)),
              )
            : h(Mui.TextField, { key: name, label, value: current, onChange: set(name), size: 'small', sx: { flex: 1 }, helperText }),
          h(
            Mui.Button,
            { key: `${name}-list`, type: 'button', size: 'small', variant: 'outlined', onClick, disabled: !ipc || Boolean(busy) || !required, sx: { mt: 0.5 } },
            busy === channel ? 'Listing...' : button,
          ),
        );
      };

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const preview = normalize(form);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Babelfish for PostgreSQL Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          { component: 'form', onSubmit: save, sx: { maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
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
          picker('database', 'Database', databases, 'The T-SQL database (sys.databases); master if empty', 'List databases', listDatabases, 'babelfish:list-databases'),
          picker('schema', 'Schema', schemas, 'The T-SQL schema; dbo if empty. dbt builds models in its PostgreSQL schema', 'List schemas', listSchemas, 'babelfish:list-schemas'),
          select('language', 'Query language', LANGUAGE_OPTIONS, 'For the SQL Editor and Notebooks. A first line "-- babelfish: postgres" or "-- babelfish: tsql" picks the other one for that statement'),
          h(Mui.FormControlLabel, {
            key: 'encrypt',
            label: 'Encrypt (TLS on the TDS port)',
            control: h(Mui.Checkbox, { checked: form.encrypt === true, onChange: toggle('encrypt'), size: 'small' }),
          }),
          form.encrypt === true &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate without checking it',
              control: h(Mui.Checkbox, { checked: form.trustServerCertificate !== false, onChange: toggle('trustServerCertificate'), size: 'small' }),
            }),
          h(
            Mui.Accordion,
            { key: 'postgres-side', disableGutters: true },
            h(Mui.AccordionSummary, { key: 'summary' }, `PostgreSQL side (dbt): ${preview.pgDatabase}, schema ${preview.pgSchema}`),
            h(
              Mui.AccordionDetails,
              { key: 'details', sx: { display: 'flex', flexDirection: 'column', gap: 2 } },
              h(Mui.TextField, {
                key: 'pgDatabase',
                label: 'PostgreSQL database',
                value: form.pgDatabase || '',
                onChange: set('pgDatabase'),
                size: 'small',
                helperText: 'Where Babelfish was set up (babelfishpg_tsql.database_name): babelfish_db by default',
              }),
              select('migrationMode', 'Migration mode', MODE_OPTIONS, 'Set when Babelfish was set up; "Check server" and "List schemas" read it'),
              h(Mui.TextField, {
                key: 'pgSchema',
                label: 'PostgreSQL schema',
                value: form.pgSchema || '',
                onChange: set('pgSchema'),
                size: 'small',
                placeholder: preview.pgSchema,
                helperText: `From the server's map (List schemas); empty: ${mappedSchema(preview.database, preview.schema, preview.migrationMode)}`,
              }),
              select('sslmode', 'SSL mode (PostgreSQL port)', SSL_OPTIONS, 'Aurora: require or verify-full. A local server: disable'),
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (both drivers are inside the extension). dbt uses the dbt-postgres adapter on the PostgreSQL port (Settings > dbt Core).',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              { key: 'test', type: 'button', variant: 'contained', onClick: () => test(toSave()), disabled: isTesting || !required },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              { key: 'check', type: 'button', variant: 'outlined', onClick: checkServer, disabled: !ipc || Boolean(busy) || !required },
              busy === 'babelfish:server-info' ? 'Checking...' : 'Check server',
            ),
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#0E7C86',
            Form: BabelfishForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 1433}/${conn.database || 'master'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run: the PostgreSQL side, where dbt connects.
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.pgDatabase || 'babelfish_db';
              if (field === 'schema') return normalize(conn).pgSchema;
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, mappedSchema, describeInfo },
    };
  },
);
