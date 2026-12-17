{#
  Vitess fixes for dbt-mysql. Copy this file into the dbt project's macros/
  folder. In an unsharded keyspace dbt-mysql already works (one MySQL holds
  the whole keyspace); there these macros only fix the listing (1) and
  write views in place (5). In a sharded keyspace they keep dbt correct:

  1. Relations and schemas are listed with the keyspace name. Through
     vtgate, information_schema answers with the shard's own database name
     (vt_<keyspace>...), so dbt-mysql never found the models it had built
     and an incremental model was rebuilt from scratch on every run.
  2. Tables: dbt-mysql's CREATE TABLE ... AS SELECT goes to every shard as
     it is, so each shard builds the model from its own rows only (a GROUP
     BY gives one partial row per shard) and the new table has no vindex.
     Here the table is created empty from the query, gets a vindex in the
     vschema, and is filled with INSERT ... SELECT, which vtgate plans over
     all shards and routes row by row to the shard its vindex picks. The
     vindex comes from the model's config `vindex`: "xxhash(customer_id)",
     "hash(id)"; without it, the first column with xxhash.
  3. A rename carries the table's vindexes along, and a dropped temporary
     or backup table leaves the vschema too.
  4. The temporary and backup tables of a run get the run's own suffix, so
     what a failed run left in the vschema never blocks the next one.
  5. Views are written in place with CREATE OR REPLACE VIEW: vtgate learns
     about a renamed view only later, through schema tracking.

  Vitess offers no way to ask whether a table has its own vschema entry
  without an error for one that has none, so the macros keep track by
  name. A sharded table built earlier without them has no vindex: drop it
  once (and the table it replaces is rebuilt on the next run).
#}

{% macro vitess_sharded_keyspaces() %}
  {% set found = [] %}
  {% if execute %}
    {% for row in run_query('show vschema keyspaces') %}
      {% if (row[1] | string | lower) == 'true' %}{% do found.append(row[0] | string) %}{% endif %}
    {% endfor %}
  {% endif %}
  {{ return(found) }}
{% endmacro %}

{% macro vitess_is_sharded(keyspace) %}
  {{ return(execute and (keyspace | string) in vitess_sharded_keyspaces()) }}
{% endmacro %}

{% macro vitess_name(relation) %}
  {{ return('`' ~ relation.schema ~ '`.`' ~ relation.identifier ~ '`') }}
{% endmacro %}

{# The vindexes of a table that has its own vschema entry: [{columns, name}]. #}
{% macro vitess_table_vindexes(relation) %}
  {% set found = [] %}
  {% for row in run_query('show vschema vindexes on ' ~ vitess_name(relation)) %}
    {% do found.append({'columns': row[0] | string, 'name': row[1] | string}) %}
  {% endfor %}
  {{ return(found) }}
{% endmacro %}

{# "xxhash(customer_id)" -> {type: xxhash, column: customer_id}. #}
{% macro vitess_parse_vindex(spec, default_column) %}
  {% set text = (spec or '') | string | trim %}
  {% if '(' in text %}
    {% set kind = text.split('(')[0] | trim %}
    {% set column = text.split('(')[1].split(')')[0] | trim %}
  {% elif text %}
    {% set kind = text %}{% set column = default_column %}
  {% else %}
    {% set kind = 'xxhash' %}{% set column = default_column %}
  {% endif %}
  {{ return({'type': kind, 'column': column}) }}
{% endmacro %}

{# Adds a vindex of that type on the column; the keyspace's vindex of that
   name is created on first use. #}
{% macro vitess_add_vindex(relation, vindex) %}
  {% set existing = [] %}
  {% for row in run_query('show vschema vindexes') %}
    {% if (row[0] | string) == relation.schema %}{% do existing.append(row[1] | string) %}{% endif %}
  {% endfor %}
  {% set using = '' if vindex.type in existing else ' using `' ~ vindex.type ~ '`' %}
  {% do run_query('alter vschema on ' ~ vitess_name(relation) ~ ' add vindex `' ~ vindex.type ~ '`(`' ~ vindex.column ~ '`)' ~ using) %}
{% endmacro %}

{# 1. Listing, with the keyspace name. #}
{% macro mysql__list_schemas(database) %}
  {% call statement('list_schemas', fetch_result=True, auto_begin=False) -%}
    show databases
  {%- endcall %}
  {{ return(load_result('list_schemas').table) }}
{% endmacro %}

{% macro mysql__list_relations_without_caching(schema_relation) %}
  {% call statement('list_relations_without_caching', fetch_result=True) -%}
    select
      null as "database",
      table_name as name,
      '{{ schema_relation.schema }}' as "schema",
      case when table_type = 'BASE TABLE' then 'table'
           when table_type = 'VIEW' then 'view'
           else table_type
      end as table_type
    from information_schema.tables
    where table_schema = '{{ schema_relation.schema }}'
  {% endcall %}
  {{ return(load_result('list_relations_without_caching').table) }}
{% endmacro %}

{# 4. The run's own temporary and backup names in a sharded keyspace. #}
{% macro vitess_run_suffix(relation, suffix) %}
  {% set tail = suffix ~ '_' ~ (invocation_id | replace('-', ''))[:8] %}
  {{ return(relation.incorporate(path={'identifier': relation.identifier[:(64 - tail | length)] ~ tail})) }}
{% endmacro %}

{% macro mysql__make_intermediate_relation(base_relation, suffix) %}
  {% if vitess_is_sharded(base_relation.schema) %}
    {{ return(vitess_run_suffix(base_relation, suffix)) }}
  {% endif %}
  {{ return(default__make_intermediate_relation(base_relation, suffix)) }}
{% endmacro %}

{% macro mysql__make_backup_relation(base_relation, backup_relation_type, suffix) %}
  {% if vitess_is_sharded(base_relation.schema) %}
    {{ return(vitess_run_suffix(base_relation, suffix).incorporate(type=backup_relation_type)) }}
  {% endif %}
  {{ return(default__make_backup_relation(base_relation, backup_relation_type, suffix)) }}
{% endmacro %}

{# 2. Tables. #}
{% macro mysql__create_table_as(temporary, relation, sql) -%}
  {%- set sql_header = config.get('sql_header', none) -%}
  {%- set contract_config = config.get('contract') -%}
  {%- if not temporary and not contract_config.enforced and vitess_is_sharded(relation.schema) -%}
    {% do run_query('create table ' ~ vitess_name(relation) ~ ' as select * from (' ~ sql ~ ') as dbt_vitess_shape where 1 = 0') %}
    {% set columns = get_columns_in_query(sql) %}
    {% do vitess_add_vindex(relation, vitess_parse_vindex(config.get('vindex'), columns[0])) %}
    {{ sql_header if sql_header is not none }}
    insert into {{ vitess_name(relation) }} ({% for column in columns %}`{{ column }}`{{ ', ' if not loop.last }}{% endfor %})
    select * from (
      {{ sql }}
    ) as dbt_vitess_rows
  {%- else -%}
    {{ sql_header if sql_header is not none }}
    create {% if temporary: -%}temporary{%- endif %} table
      {{ relation.include(database=False) }}
      {% if contract_config.enforced %}
        {{ get_assert_columns_equivalent(sql) }}
        {{ get_table_columns_and_constraints() }}
        {%- set sql = get_select_subquery(sql) %}
      {% else %}
        as
      {% endif %}
      (
        {{ sql }}
      )
  {%- endif -%}
{% endmacro %}

{# 3. A rename carries the vindexes along. #}
{% macro mysql__rename_relation(from_relation, to_relation) -%}
  {% set sharded = from_relation.type == 'table' and vitess_is_sharded(to_relation.schema) %}
  {% set moved = vitess_table_vindexes(from_relation) if sharded else [] %}
  {% call statement('drop_relation') %}
    drop {{ to_relation.type }} if exists {{ to_relation }} cascade
  {% endcall %}
  {% call statement('rename_relation') %}
    rename table {{ from_relation }} to {{ to_relation }}
  {% endcall %}
  {% if sharded %}
    {% for vindex in moved %}
      {% do run_query('alter vschema on ' ~ vitess_name(to_relation) ~ ' add vindex `' ~ vindex.name ~ '`(' ~ vindex.columns ~ ')') %}
    {% endfor %}
    {% do run_query('alter vschema drop table ' ~ vitess_name(from_relation)) %}
  {% endif %}
{% endmacro %}

{# dbt drops the backup table at the end of every table model, also when
   there was none. Only the run's own backup table that exists is known to
   have a vschema entry (its vindexes came with the rename). #}
{% macro mysql__drop_relation(relation) -%}
  {% set entry = [] %}
  {% if relation.type == 'table' and '__dbt_backup_' in relation.identifier and vitess_is_sharded(relation.schema) %}
    {% for row in run_query("show tables from `" ~ relation.schema ~ "` like '" ~ relation.identifier ~ "'") %}
      {% if (row[0] | string) == relation.identifier %}{% do entry.append(1) %}{% endif %}
    {% endfor %}
  {% endif %}
  {% call statement('drop_relation', auto_begin=False) -%}
    drop {{ relation.type }} if exists {{ relation }}
  {%- endcall %}
  {% if entry | length > 0 %}
    {% do run_query('alter vschema drop table ' ~ vitess_name(relation)) %}
  {% endif %}
{% endmacro %}

{# 5. Views in place. #}
{% materialization view, adapter='mysql' %}
  {%- set target_relation = this.incorporate(type='view') -%}
  {%- set existing_relation = load_cached_relation(this) -%}
  {{ run_hooks(pre_hooks, inside_transaction=False) }}
  {{ run_hooks(pre_hooks, inside_transaction=True) }}
  {% if existing_relation is not none and existing_relation.type != 'view' %}
    {{ adapter.drop_relation(existing_relation) }}
  {% endif %}
  {% call statement('main') -%}
    create or replace view {{ target_relation }} as
      {{ sql }}
  {%- endcall %}
  {% do persist_docs(target_relation, model) %}
  {{ run_hooks(post_hooks, inside_transaction=True) }}
  {{ adapter.commit() }}
  {{ run_hooks(post_hooks, inside_transaction=False) }}
  {{ return({'relations': [target_relation]}) }}
{% endmaterialization %}
