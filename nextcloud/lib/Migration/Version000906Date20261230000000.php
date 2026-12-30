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
 * Invitations carried into the web app installed on an iPhone's Home Screen
 * (lib/Service/HandoffService.php): sealed bytes under the SHA-256 of an opaque id, one hour,
 * single use.
 */
class Version000906Date20261230000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('triangulair_handoff')) {
			return null;
		}
		$t = $schema->createTable('triangulair_handoff');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('id_hash', Types::STRING, ['notnull' => true, 'length' => 64]);
		$t->addColumn('sealed', Types::TEXT, ['notnull' => true]);
		$t->addColumn('expires_at', Types::BIGINT, ['notnull' => true]);
		$t->setPrimaryKey(['id']);
		$t->addUniqueIndex(['id_hash'], 'tl_handoff_id');
		$t->addIndex(['expires_at'], 'tl_handoff_exp');
		return $schema;
	}
}
