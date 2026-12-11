import type { TSelectOption } from '@xpert-ai/headless-ui'

export function createMySqlColumnTypes(): TSelectOption<string>[] {
  return [
    // Numeric types - Integers
    {
      value: 'tinyint',
      label: {
        en_US: 'tinyint',
        zh_Hans: 'tinyint'
      }
    },
    {
      value: 'smallint',
      label: {
        en_US: 'smallint',
        zh_Hans: 'smallint'
      }
    },
    {
      value: 'mediumint',
      label: {
        en_US: 'mediumint',
        zh_Hans: 'mediumint'
      }
    },
    {
      value: 'number',
      label: {
        en_US: 'int',
        zh_Hans: 'int'
      }
    },
    {
      value: 'bigint',
      label: {
        en_US: 'bigint',
        zh_Hans: 'bigint'
      }
    },
    // Numeric types - Floating point
    {
      value: 'float',
      label: {
        en_US: 'float',
        zh_Hans: 'float'
      }
    },
    {
      value: 'double',
      label: {
        en_US: 'double',
        zh_Hans: 'double'
      }
    },
    {
      value: 'decimal',
      label: {
        en_US: 'decimal',
        zh_Hans: 'decimal'
      }
    },
    // String types - Fixed/Variable length
    {
      value: 'char',
      label: {
        en_US: 'char',
        zh_Hans: 'char'
      }
    },
    {
      value: 'string',
      label: {
        en_US: 'varchar',
        zh_Hans: 'varchar'
      }
    },
    // String types - Text
    {
      value: 'tinytext',
      label: {
        en_US: 'tinytext',
        zh_Hans: 'tinytext'
      }
    },
    {
      value: 'text',
      label: {
        en_US: 'text',
        zh_Hans: 'text'
      }
    },
    {
      value: 'mediumtext',
      label: {
        en_US: 'mediumtext',
        zh_Hans: 'mediumtext'
      }
    },
    {
      value: 'longtext',
      label: {
        en_US: 'longtext',
        zh_Hans: 'longtext'
      }
    },
    // String types - Binary
    {
      value: 'tinyblob',
      label: {
        en_US: 'tinyblob',
        zh_Hans: 'tinyblob'
      }
    },
    {
      value: 'blob',
      label: {
        en_US: 'blob',
        zh_Hans: 'blob'
      }
    },
    {
      value: 'mediumblob',
      label: {
        en_US: 'mediumblob',
        zh_Hans: 'mediumblob'
      }
    },
    {
      value: 'longblob',
      label: {
        en_US: 'longblob',
        zh_Hans: 'longblob'
      }
    },
    // String types - Special
    {
      value: 'enum',
      label: {
        en_US: 'enum',
        zh_Hans: 'enum'
      }
    },
    {
      value: 'set',
      label: {
        en_US: 'set',
        zh_Hans: 'set'
      }
    },
    // Date and time types
    {
      value: 'date',
      label: {
        en_US: 'date',
        zh_Hans: 'date'
      }
    },
    {
      value: 'time',
      label: {
        en_US: 'time',
        zh_Hans: 'time'
      }
    },
    {
      value: 'datetime',
      label: {
        en_US: 'datetime',
        zh_Hans: 'datetime'
      }
    },
    {
      value: 'timestamp',
      label: {
        en_US: 'timestamp',
        zh_Hans: 'timestamp'
      }
    },
    {
      value: 'year',
      label: {
        en_US: 'year',
        zh_Hans: 'year'
      }
    },
    // JSON type
    {
      value: 'object',
      label: {
        en_US: 'json',
        zh_Hans: 'json'
      }
    },
    // Spatial types
    {
      value: 'geometry',
      label: {
        en_US: 'geometry',
        zh_Hans: 'geometry'
      }
    },
    {
      value: 'point',
      label: {
        en_US: 'point',
        zh_Hans: 'point'
      }
    },
    {
      value: 'linestring',
      label: {
        en_US: 'linestring',
        zh_Hans: 'linestring'
      }
    },
    {
      value: 'polygon',
      label: {
        en_US: 'polygon',
        zh_Hans: 'polygon'
      }
    },
    {
      value: 'multipoint',
      label: {
        en_US: 'multipoint',
        zh_Hans: 'multipoint'
      }
    },
    {
      value: 'multilinestring',
      label: {
        en_US: 'multilinestring',
        zh_Hans: 'multilinestring'
      }
    },
    {
      value: 'multipolygon',
      label: {
        en_US: 'multipolygon',
        zh_Hans: 'multipolygon'
      }
    },
    {
      value: 'geometrycollection',
      label: {
        en_US: 'geometrycollection',
        zh_Hans: 'geometrycollection'
      }
    },
    // Other
    {
      value: 'boolean',
      label: {
        en_US: 'boolean',
        zh_Hans: 'boolean'
      }
    }
  ]
}

export function createPostgresColumnTypes(): TSelectOption<string>[] {
  return [
    // Numeric types - Integers
    {
      value: 'smallint',
      label: {
        en_US: 'smallint',
        zh_Hans: 'smallint'
      }
    },
    {
      value: 'number',
      label: {
        en_US: 'integer',
        zh_Hans: 'integer'
      }
    },
    {
      value: 'bigint',
      label: {
        en_US: 'bigint',
        zh_Hans: 'bigint'
      }
    },
    {
      value: 'serial',
      label: {
        en_US: 'serial',
        zh_Hans: 'serial'
      }
    },
    {
      value: 'bigserial',
      label: {
        en_US: 'bigserial',
        zh_Hans: 'bigserial'
      }
    },
    // Numeric types - Floating point
    {
      value: 'real',
      label: {
        en_US: 'real',
        zh_Hans: 'real'
      }
    },
    {
      value: 'float',
      label: {
        en_US: 'double precision',
        zh_Hans: 'double precision'
      }
    },
    {
      value: 'decimal',
      label: {
        en_US: 'numeric',
        zh_Hans: 'numeric'
      }
    },
    {
      value: 'money',
      label: {
        en_US: 'money',
        zh_Hans: 'money'
      }
    },
    // String types
    {
      value: 'char',
      label: {
        en_US: 'char',
        zh_Hans: 'char'
      }
    },
    {
      value: 'string',
      label: {
        en_US: 'varchar',
        zh_Hans: 'varchar'
      }
    },
    {
      value: 'text',
      label: {
        en_US: 'text',
        zh_Hans: 'text'
      }
    },
    {
      value: 'bytea',
      label: {
        en_US: 'bytea',
        zh_Hans: 'bytea'
      }
    },
    // Date and time types
    {
      value: 'date',
      label: {
        en_US: 'date',
        zh_Hans: 'date'
      }
    },
    {
      value: 'time',
      label: {
        en_US: 'time',
        zh_Hans: 'time'
      }
    },
    {
      value: 'timetz',
      label: {
        en_US: 'timetz',
        zh_Hans: 'timetz'
      }
    },
    {
      value: 'datetime',
      label: {
        en_US: 'timestamp',
        zh_Hans: 'timestamp'
      }
    },
    {
      value: 'timestamp',
      label: {
        en_US: 'timestamptz',
        zh_Hans: 'timestamptz'
      }
    },
    {
      value: 'interval',
      label: {
        en_US: 'interval',
        zh_Hans: 'interval'
      }
    },
    // Boolean type
    {
      value: 'boolean',
      label: {
        en_US: 'boolean',
        zh_Hans: 'boolean'
      }
    },
    // JSON types
    {
      value: 'json',
      label: {
        en_US: 'json',
        zh_Hans: 'json'
      }
    },
    {
      value: 'object',
      label: {
        en_US: 'jsonb',
        zh_Hans: 'jsonb'
      }
    },
    // UUID type
    {
      value: 'uuid',
      label: {
        en_US: 'uuid',
        zh_Hans: 'uuid'
      }
    },
    // Geometric types
    {
      value: 'point',
      label: {
        en_US: 'point',
        zh_Hans: 'point'
      }
    },
    {
      value: 'line',
      label: {
        en_US: 'line',
        zh_Hans: 'line'
      }
    },
    {
      value: 'circle',
      label: {
        en_US: 'circle',
        zh_Hans: 'circle'
      }
    },
    // XML type
    {
      value: 'xml',
      label: {
        en_US: 'xml',
        zh_Hans: 'xml'
      }
    }
  ]
}
