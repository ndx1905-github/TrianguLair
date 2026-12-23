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
 * Account requests (lib/Service/AccountRequestService.php): a visitor's request, sealed in their
 * browser to an administrator's requests key, and the administrator's sealed answer. The visitor's
 * polling secret is stored as a SHA-256 hash only.
 */
class Version000902Date20261223000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if (!$schema->hasTable('triangulair_requests')) {
			$t = $schema->createTable('triangulair_requests');
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true, 'unsigned' => true]);
			$t->addColumn('req_id', Types::STRING, ['notnull' => true, 'length' => 32]);
			$t->addColumn('poll_hash', Types::STRING, ['notnull' => true, 'length' => 64]);
			$t->addColumn('sealed_to', Types::STRING, ['notnull' => true, 'length' => 64]);
			$t->addColumn('sealed', Types::TEXT, ['notnull' => false]);
			$t->addColumn('status', Types::STRING, ['notnull' => true, 'length' => 16, 'default' => 'pending']);
			$t->addColumn('answer', Types::TEXT, ['notnull' => false]);
			$t->addColumn('created_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['req_id'], 'tl_req_id');
			$t->addIndex(['status'], 'tl_req_status');
		}
		return $schema;
	}
}
