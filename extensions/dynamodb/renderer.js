// UI half of the Amazon DynamoDB extension: the tile, form and icon of a
// DynamoDB connection. A plain script in AMD shape, written without a build
// step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.dynamodb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for DynamoDB,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'dynamodb',
      displayName: 'Amazon DynamoDB',
      aliases: ['dynamo', 'aws-dynamodb', 'ddb'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFtYXpvbiBEeW5hbW9EQjwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzJFNUE4OCIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PGVsbGlwc2UgY3g9IjEyIiBjeT0iNSIgcng9IjYiIHJ5PSIyIi8+PHBhdGggZD0iTTYgNXYzLjVjMCAxLjEgMi43IDIgNiAyczYtLjkgNi0yVjUiLz48L2c+PHRleHQgeD0iMTIiIHk9IjE5LjUiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjkiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPkRZPC90ZXh0Pjwvc3ZnPgo=';

    const emptyConnection = (name) => ({
      type: 'dynamodb',
      name: name || '',
      region: 'us-east-1',
      endpoint: '',
      accessKeyId: '',
      secretAccessKey: '',
      sessionToken: '',
      consistentRead: false,
      sampleSize: 20,
      tableFilter: '',
    });

    // What is saved: trimmed text and the sample size as a number.
    const normalize = (form) => {
      const sample = String(form.sampleSize == null ? '' : form.sampleSize).trim();
      return {
        ...form,
        type: 'dynamodb',
        region: String(form.region || '').trim(),
        endpoint: String(form.endpoint || '').trim().replace(/\/+$/, ''),
        accessKeyId: String(form.accessKeyId || '').trim(),
        secretAccessKey: String(form.secretAccessKey || ''),
        sessionToken: String(form.sessionToken || '').trim(),
        consistentRead: Boolean(form.consistentRead),
        sampleSize: sample === '' ? 20 : Number(sample),
        tableFilter: String(form.tableFilter || '').trim(),
      };
    };

    // Puts the keys in Studio's keystore (db-user-<name> for the access key
    // ID, db-password-<name> for the secret, db-token-<name> for a session
    // token), the way Studio's own forms do on save. An empty one removes an
    // old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.accessKeyId, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.secretAccessKey, secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(conn.sessionToken, secure.setDatabaseToken, secure.deleteDatabaseToken);
    };

    const listDetails = (conn) => (conn.endpoint ? `${conn.endpoint} (${conn.region || 'us-east-1'})` : `AWS ${conn.region || 'us-east-1'}`);

    // Set by activate: how the form asks the main half for the tables.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DynamoDbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'dynamodb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'DynamoDB did not answer ListTables.' }),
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
          setStatus({ severity: 'error', text: `Could not store the keys: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the table names.
      const listTables = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('dynamodb:list-tables', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list tables: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Tables: ${answer.items.join(', ')}` : 'No tables in this region yet.',
            });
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
          placeholder: spec.placeholder,
          helperText: spec.helperText,
        });

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: toggle(name), size: 'small' }),
        });

      const reachable =
        Boolean(String(form.region || '').trim()) &&
        Boolean(String(form.accessKeyId || '').trim()) &&
        Boolean(String(form.secretAccessKey || ''));

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Amazon DynamoDB Connection',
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
          renderField({ name: 'region', label: 'Region', required: true, helperText: 'Such as us-east-1 or eu-west-2 (any region works for DynamoDB Local)' }),
          renderField({
            name: 'endpoint',
            label: 'Endpoint',
            placeholder: 'http://localhost:8000',
            helperText: "Optional. Empty: the region's AWS endpoint. DynamoDB Local: http://localhost:8000",
          }),
          renderField({ name: 'accessKeyId', label: 'Access key ID', required: true, helperText: 'Any value for DynamoDB Local' }),
          renderField({ name: 'secretAccessKey', label: 'Secret access key', type: 'password', required: true }),
          renderField({
            name: 'sessionToken',
            label: 'Session token',
            type: 'password',
            helperText: 'Optional: only for temporary credentials (AWS STS, IAM Identity Center)',
          }),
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
                checkbox('consistentRead', 'Strongly consistent reads (twice the read cost on AWS)'),
                renderField({
                  name: 'sampleSize',
                  label: 'Items sampled per table for the Data tree',
                  helperText: 'Attributes other than the keys are found in a few items (a Scan with a limit). 0 shows the keys only.',
                }),
                renderField({
                  name: 'tableFilter',
                  label: 'Tables shown in the Data tree',
                  helperText: 'Optional: names separated by commas. Empty shows every table.',
                }),
              ]
            : []),
          h(
            Mui.Button,
            {
              key: 'list-tables',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listTables,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List tables',
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to the DynamoDB API directly, with no SDK to install. Queries are PartiQL (SELECT ... FROM "table" WHERE ...); read an index with FROM "table"."index". Stop ends the running request. There is no dbt adapter for DynamoDB, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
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
            accentColor: '#2E5A88',
            Form: DynamoDbForm,
            listDetails,
            // No dbt profile, so no fields to set before dbt runs.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, listDetails },
    };
  },
);
