<?php
/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Administration › Sharing › TrianguLair: hosted guests. js/admin.js saves.
 *
 * @var array $_
 * @var \OCP\IL10N $l
 */
$s = $_['settings'];
$mb = static fn (int $bytes): int => intdiv($bytes, 1024 * 1024);
?>
<div id="triangulair-admin" class="section"
	data-api="<?php p($_['api']); ?>"
	data-saved="<?php p($l->t('Saved')); ?>"
	data-error="<?php p($l->t('Could not save')); ?>">
	<h2><?php p($l->t('TrianguLair: hosted guests')); ?></h2>
	<p class="settings-hint"><?php p($l->t('Users can invite people who have no storage: they get a TrianguLair storage in the inviting user\'s files (it counts in that user\'s quota), without a Nextcloud account. Their files are end-to-end encrypted; photos are not stored.')); ?></p>
	<form id="triangulair-admin-form">
		<p>
			<input type="checkbox" class="checkbox" id="triangulair-hosting-enabled" name="enabled" <?php if ($s['enabled']) { print_unescaped('checked'); } ?>>
			<label for="triangulair-hosting-enabled"><?php p($l->t('Allow users to host guests')); ?></label>
		</p>
		<p class="triangulair-row">
			<label for="triangulair-default-quota"><?php p($l->t('Default space per guest (MB)')); ?></label>
			<input type="number" id="triangulair-default-quota" name="defaultQuotaMb" min="1" value="<?php p((string)$mb($s['defaultQuota'])); ?>">
		</p>
		<p class="triangulair-row">
			<label for="triangulair-max-quota"><?php p($l->t('Largest space a user may give (MB)')); ?></label>
			<input type="number" id="triangulair-max-quota" name="maxQuotaMb" min="1" value="<?php p((string)$mb($s['maxQuota'])); ?>">
		</p>
		<p>
			<input type="checkbox" class="checkbox" id="triangulair-delete-on-uninstall" name="deleteOnUninstall" <?php if ($s['deleteOnUninstall']) { print_unescaped('checked'); } ?>>
			<label for="triangulair-delete-on-uninstall"><?php p($l->t('Delete the guests\' spaces when the app is disabled or removed')); ?></label>
		</p>
		<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
		<span class="triangulair-msg" id="triangulair-admin-msg" role="status"></span>
	</form>
</div>
