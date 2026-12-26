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
 * The folder layout (lib/Service/LayoutService.php): each hosted guest's folder is found by its
 * file id (`folder_id`), wherever the owner moved or renamed it; `space_deleted` when the owner
 * deleted it by hand. The files themselves are moved on the owner's first request (not here).
 */
class Version000904Date20261227000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if (!$schema->hasTable('triangulair_guests')) {
			return null;
		}
		$t = $schema->getTable('triangulair_guests');
		$changed = false;
		if (!$t->hasColumn('folder_id')) {
			$t->addColumn('folder_id', Types::BIGINT, ['notnull' => false]);
			$changed = true;
		}
		if (!$t->hasColumn('space_deleted')) {
			$t->addColumn('space_deleted', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
			$changed = true;
		}
		return $changed ? $schema : null;
	}
}
