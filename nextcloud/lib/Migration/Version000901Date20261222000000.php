<?php

declare(strict_types=1);

/**
 * SPDX-License-Identifier: MPL-2.0
 */

namespace OCA\TrianguLair\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/**
 * "Keys kept in Nextcloud" (lib/Service/KeyService.php): one row per user, the user's identity
 * secret wrapped on the device with a random key (`wrapped`), and that key encrypted with this
 * server's secret (`wrap_key`, ICrypto). Never in the user's files, never public.
 */
class Version000901Date20261222000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if (!$schema->hasTable('triangulair_keys')) {
			$t = $schema->createTable('triangulair_keys');
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true, 'unsigned' => true]);
			$t->addColumn('uid', Types::STRING, ['notnull' => true, 'length' => 64]);
			// The public owner id ("ed25519:…"), to tell which identity the blob holds.
			$t->addColumn('owner', Types::STRING, ['notnull' => true, 'length' => 96]);
			$t->addColumn('format', Types::INTEGER, ['notnull' => true, 'default' => 1]);
			$t->addColumn('rotation', Types::INTEGER, ['notnull' => true, 'default' => 0]);
			$t->addColumn('wrapped', Types::TEXT, ['notnull' => true]);
			$t->addColumn('wrap_key', Types::TEXT, ['notnull' => true]);
			$t->addColumn('created_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->addColumn('updated_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['uid'], 'tl_keys_uid');
		}
		return $schema;
	}
}
