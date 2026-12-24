<?php
/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Nextcloud › Settings › TrianguLair (Nextcloud's own settings look). js/personal.js saves.
 *
 * @var array $_
 * @var \OCP\IL10N $l
 */
$share = $_['share'];
$problems = [
	'linksDisabled' => $l->t('Your Nextcloud does not allow public links: your friends cannot read what you share. Ask your administrator to allow links.'),
	'passwordEnforced' => $l->t('Your Nextcloud requires a password on public links: your friends\' apps cannot read through such a link. Ask your administrator to make the password optional.'),
	'publicDavMissing' => $l->t('This Nextcloud is older than version 29: your friends cannot read the folder\'s public link yet.'),
	'failed' => $l->t('The public link could not be made. Try again later.'),
];
?>
<div id="triangulair-settings"
	data-api="<?php p($_['api']); ?>"
	data-saved="<?php p($l->t('Saved')); ?>"
	data-error="<?php p($l->t('Could not save')); ?>"
	data-moved="<?php p($l->t('Folder moved')); ?>"
	data-folder-exists="<?php p($l->t('A folder with that name already exists.')); ?>"
	data-invalid-folder="<?php p($l->t('Choose a folder name without “..”, hidden folders or special characters.')); ?>"
	data-invalid-ollama="<?php p($l->t('Type an address such as https://ollama.example.org.')); ?>"
	data-invalid-tshare-url="<?php p($l->t('This address is not allowed: use an address this server reaches on its own network, such as http://127.0.0.1:11434.')); ?>"
	data-invalid-model="<?php p($l->t('Type a model name such as qwen2.5:7b.')); ?>"
	data-tshare-revoked="<?php p($l->t('No key is active yet.')); ?>"
	data-link-ok="<?php p($l->t('The public link is ready.')); ?>"
	data-problem-links-disabled="<?php p($problems['linksDisabled']); ?>"
	data-problem-password-enforced="<?php p($problems['passwordEnforced']); ?>"
	data-problem-public-dav-missing="<?php p($problems['publicDavMissing']); ?>"
	data-problem-failed="<?php p($problems['failed']); ?>">

	<div class="section">
		<h2><?php p($l->t('Storage')); ?></h2>
		<p class="settings-hint"><?php p($l->t('TrianguLair keeps your places, encrypted on your devices, in this folder of your files. Your Nextcloud only sees encrypted files.')); ?></p>
		<form id="triangulair-folder-form" class="triangulair-row">
			<label for="triangulair-folder"><?php p($l->t('Folder')); ?></label>
			<input type="text" id="triangulair-folder" name="folder" value="<?php p($_['folder']); ?>" maxlength="200" autocomplete="off" spellcheck="false">
			<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
			<button type="button" class="button" id="triangulair-folder-move"><?php p($l->t('Move or rename')); ?></button>
			<span class="triangulair-msg" id="triangulair-folder-msg" role="status"></span>
		</form>
		<p class="settings-hint"><?php p($l->t('“Save” chooses another folder (TrianguLair then offers to move your places to it). “Move or rename” moves the current folder itself: nothing is copied, its links follow it and your devices find it again. You can also move or rename it in Files.')); ?></p>
	</div>

	<div class="section">
		<h2><?php p($l->t('Sharing with friends')); ?></h2>
		<p class="settings-hint"><?php p($l->t('Your friends\' apps read what you share through a read-only public link of the folder. They can only read encrypted files: what each friend sees is decided in TrianguLair.')); ?></p>
		<p id="triangulair-share-state">
		<?php if ($share !== null && $share['readUrl'] !== null): ?>
			<?php p($l->t('The public link is ready.')); ?>
			<?php if ($share['expiration'] !== null): ?>
				<?php p($l->t('Your Nextcloud makes it expire on %s: renew it before then.', [$share['expiration']])); ?>
			<?php endif; ?>
		<?php elseif ($share !== null && $share['problem'] !== null && isset($problems[$share['problem']])): ?>
			<?php p($problems[$share['problem']]); ?>
		<?php else: ?>
			<?php p($l->t('There is no public link yet: TrianguLair makes it when you first open it.')); ?>
		<?php endif; ?>
		</p>
		<button type="button" class="button" id="triangulair-share"><?php p($l->t('Create or repair the public link')); ?></button>
		<span class="triangulair-msg" id="triangulair-share-msg" role="status"></span>
	</div>

	<div class="section">
		<h2><?php p($l->t('Phones')); ?></h2>
		<p class="settings-hint"><?php p($l->t('To add your phone, open TrianguLair, then Settings › Devices › Add a device › My phone, and scan the QR code. Your phone gets its own app password.')); ?></p>
		<p class="settings-hint">
			<?php p($l->t('To remove a phone\'s access, revoke its app password in')); ?>
			<a href="<?php p($_['securityUrl']); ?>"><?php p($l->t('Settings › Security › Devices & sessions')); ?></a>.
		</p>
		<p class="settings-hint"><?php p($l->t('The address of TrianguLair for phones and friends: %s', [$_['webUrl']])); ?></p>
	</div>

	<?php $ts = $_['translateShare']; ?>
	<div class="section" id="triangulair-tshare">
		<h2><?php p($l->t('My Ollama server for translations')); ?></h2>
		<p class="settings-hint"><?php p($l->t('An Ollama server that this Nextcloud reaches on its own network (for example http://127.0.0.1:11434, or a computer on your Tailscale or Headscale network). TrianguLair then translates the comments you read with it, on all your devices, through this server: Ollama stays private. The texts are not stored.')); ?></p>
		<?php if (!$ts['allowed']): ?>
			<p class="settings-hint"><?php p($l->t('Your administrator has disabled this feature.')); ?></p>
		<?php else: ?>
		<form id="triangulair-tself-form">
			<p class="triangulair-row">
				<label for="triangulair-tshare-url"><?php p($l->t('Ollama address, as seen from this server')); ?></label>
				<input type="url" id="triangulair-tshare-url" name="url" value="<?php p($ts['url']); ?>" placeholder="http://127.0.0.1:11434" autocomplete="off" spellcheck="false">
			</p>
			<p class="triangulair-row">
				<label for="triangulair-tshare-model"><?php p($l->t('Model')); ?></label>
				<input type="text" id="triangulair-tshare-model" name="model" value="<?php p($ts['model']); ?>" placeholder="qwen2.5:7b" autocomplete="off" spellcheck="false">
			</p>
			<p class="triangulair-row">
				<label for="triangulair-tself-daily"><?php p($l->t('Translations per day, for me')); ?></label>
				<input type="number" id="triangulair-tself-daily" name="ownDaily" min="1" value="<?php p((string)$ts['ownDaily']); ?>">
			</p>
			<p class="triangulair-row">
				<label for="triangulair-tshare-max"><?php p($l->t('Longest text (characters)')); ?></label>
				<input type="number" id="triangulair-tshare-max" name="maxChars" min="1" value="<?php p((string)$ts['maxChars']); ?>">
			</p>
			<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
			<span class="triangulair-msg" id="triangulair-tself-msg" role="status"></span>
		</form>
		<p class="settings-hint"><?php p($l->t('Address of an IPv6 computer: between brackets, for example http://[fd7a:115c:a1e0::1]:11434.')); ?></p>

		<h3><?php p($l->t('Share my Ollama with my friends to translate my comments')); ?></h3>
		<p class="settings-hint"><?php p($l->t('Your friends\' apps can translate the comments you write with the server above. Ollama stays private: this server calls it for them. The texts are not stored.')); ?></p>
		<form id="triangulair-tshare-form">
			<p>
				<input type="checkbox" class="checkbox" id="triangulair-tshare-enabled" name="enabled" <?php if ($ts['enabled']) { print_unescaped('checked'); } ?>>
				<label for="triangulair-tshare-enabled"><?php p($l->t('Let my friends translate my comments with my Ollama server')); ?></label>
			</p>
			<p class="triangulair-row">
				<label for="triangulair-tshare-daily"><?php p($l->t('Translations per day, for all my friends')); ?></label>
				<input type="number" id="triangulair-tshare-daily" name="daily" min="1" value="<?php p((string)$ts['daily']); ?>">
			</p>
			<button type="submit" class="button primary"><?php p($l->t('Save')); ?></button>
			<span class="triangulair-msg" id="triangulair-tshare-msg" role="status"></span>
		</form>
		<p class="settings-hint"><?php p($l->t('Then open TrianguLair on this Nextcloud: Settings › Translation › Share with my friends. It gives your friends a key in the encrypted data they already read. A new key there makes the old one stop working.')); ?></p>
		<p class="settings-hint" id="triangulair-tshare-key">
			<?php if ($ts['tokenSet']): ?>
				<?php p($l->t('A key is active (used %s times today).', [(string)$ts['usedToday']])); ?>
			<?php else: ?>
				<?php p($l->t('No key is active yet.')); ?>
			<?php endif; ?>
		</p>
		<button type="button" class="button" id="triangulair-tshare-revoke" <?php if (!$ts['tokenSet']) { print_unescaped('disabled'); } ?>><?php p($l->t('Revoke the key')); ?></button>
		<?php endif; ?>
	</div>

	<div class="section">
		<h2><?php p($l->t('Advanced: an Ollama server called by your browser')); ?></h2>
		<p class="settings-hint"><?php p($l->t('Optional, and not needed with the server above. If you set an Ollama server in TrianguLair (Settings › Translation › Advanced), type its address here too, so that your browser may call it from TrianguLair.')); ?></p>
		<form id="triangulair-ollama-form" class="triangulair-row">
			<label for="triangulair-ollama"><?php p($l->t('Ollama server')); ?></label>
			<input type="url" id="triangulair-ollama" name="ollamaUrl" value="<?php p($_['ollamaUrl']); ?>" placeholder="https://ollama.example.org" autocomplete="off" spellcheck="false">
			<button type="submit" class="button"><?php p($l->t('Save')); ?></button>
			<span class="triangulair-msg" id="triangulair-ollama-msg" role="status"></span>
		</form>
	</div>

	<div class="section">
		<h2><?php p($l->t('Privacy')); ?></h2>
		<p class="settings-hint"><?php p($l->t('Your places and notes are encrypted on your devices before they reach your Nextcloud. To show the map and find places, your browser calls these services directly (they see your IP address and the area or the words you search, never your places):')); ?></p>
		<ul class="triangulair-hosts">
			<li><?php p($l->t('OpenFreeMap: the base map')); ?></li>
			<li><?php p($l->t('Overpass (and its public mirrors), Photon, Nominatim, OpenStreetMap: place data and search')); ?></li>
			<li><?php p($l->t('Wikimedia Commons and Wikidata: photos of places')); ?></li>
			<li><?php p($l->t('Your own Ollama server, only if you set one: the comments you ask to translate')); ?></li>
			<li><?php p($l->t('If you set your Ollama server here: this server sends it the comments you translate (and, if you share it, the ones your friends translate), and stores nothing')); ?></li>
		</ul>
		<p class="settings-hint"><?php p($l->t('Keys kept in Nextcloud (optional): to open TrianguLair from any browser logged in to Nextcloud, this server can keep a copy of your keys, and could then read your places. On by default for administrators, off by default for other users, never for hosted guests. Turn it on or off in TrianguLair › Settings; off deletes the copy.')); ?></p>
		<p class="settings-hint"><?php p($l->t('Addresses:')); ?> <?php p(implode(', ', array_map(static fn (string $h): string => (string)parse_url($h, PHP_URL_HOST), $_['thirdParty']))); ?></p>
	</div>
</div>
