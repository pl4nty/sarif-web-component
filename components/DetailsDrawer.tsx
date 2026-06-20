// Copyright (c) Microsoft Corporation. All rights reserved.
// Licensed under the MIT License.

import './DetailsDrawer.scss'
import * as React from 'react'
import {useState} from 'react'
import {observer} from 'mobx-react'
import {Artifact, Result} from 'sarif'

import {tryOr, tryLink} from './try'
import {getRepoUri} from './getRepoUri'

import {Panel} from 'azure-devops-ui/Panel'
import {ContentSize} from 'azure-devops-ui/Callout'
import {Link} from 'azure-devops-ui/Link'

// Keys that are added at runtime by RunStore/Viewer.Types and are either circular
// (run, _rule, treeItem) or otherwise not part of the original SARIF and noisy to display.
const augmentedResultKeys = new Set(['run', '_rule', 'firstDetection', 'sla', 'actions'])

// Collect the artifacts referenced by a result's locations / related locations so we can
// surface their (often rich) properties alongside the result itself.
function collectArtifacts(result: Result): { index: number, artifact: Artifact }[] {
	const artifacts = result.run?.artifacts
	if (!artifacts) return []

	const indices = new Set<number>()
	const addFromLocations = (locations: Result['locations']) => locations?.forEach(loc => {
		const index = loc.physicalLocation?.artifactLocation?.index
		if (typeof index === 'number') indices.add(index)
	})
	addFromLocations(result.locations)
	addFromLocations(result.relatedLocations)

	return [...indices]
		.filter(index => artifacts[index])
		.map(index => ({ index, artifact: artifacts[index] }))
}

const isUrl = (value: string) => /^(https?:\/\/|www\.)/i.test(value)

// Recursive viewer that renders any JSON-like value as an expandable tree, so that the
// drawer exposes every field of a result/artifact without needing a bespoke layout per type.
const JsonNode = ({ name, value, depth, defaultOpen }: { name: string, value: any, depth: number, defaultOpen?: boolean }) => {
	const [open, setOpen] = useState(defaultOpen ?? depth < 2)

	const isDate = value instanceof Date
	const isArray = Array.isArray(value)
	const isObject = !isDate && value !== null && typeof value === 'object'

	if (isObject || isArray) {
		const entries = isArray
			? (value as any[]).map((v, i) => [String(i), v] as [string, any])
			: Object.entries(value)
		const summary = isArray ? `[${entries.length}]` : `{${entries.length}}`
		return <div className="swcJsonNode">
			<div className="swcJsonKeyRow swcJsonExpandable" onClick={() => setOpen(!open)}>
				<span className="swcJsonChevron">{entries.length ? (open ? '▾' : '▸') : '·'}</span>
				<span className="swcJsonKey">{name}</span>
				<span className="swcJsonSummary">{summary}</span>
			</div>
			{open && entries.length > 0 && <div className="swcJsonChildren">
				{entries.map(([childName, childValue]) =>
					<JsonNode key={childName} name={childName} value={childValue} depth={depth + 1} />)}
			</div>}
		</div>
	}

	// Primitive (or Date) leaf.
	const text = isDate
		? (value as Date).toISOString()
		: value === undefined ? 'undefined'
		: value === null ? 'null'
		: String(value)

	return <div className="swcJsonNode">
		<div className="swcJsonKeyRow">
			<span className="swcJsonChevron">·</span>
			<span className="swcJsonKey">{name}</span>
			<span className="swcJsonColon">:</span>
			<span className={`swcJsonValue swcJsonValue--${typeof value}`}>
				{typeof value === 'string' && isUrl(value)
					? <Link href={value} target="_blank">{text}</Link>
					: text}
			</span>
		</div>
	</div>
}

const Section = ({ title, children }: { title: string, children: React.ReactNode }) =>
	<div className="swcDrawerSection">
		<div className="swcDrawerSectionTitle">{title}</div>
		{children}
	</div>

export const DetailsDrawer = observer(({ result, onDismiss }: { result?: Result, onDismiss: () => void }) => {
	if (!result) return null

	const rule = result._rule
	const ruleId = tryOr(() => rule.id || rule.guid, () => result.ruleId, () => '')
	const messageText = tryOr<string>(() => result.message.text, () => result.message.markdown, () => '')
	const artifacts = collectArtifacts(result)

	// Strip runtime-only / circular keys so the raw view is plain SARIF.
	const sanitizedResult = Object.fromEntries(
		Object.entries(result).filter(([key]) => !key.startsWith('_') && !augmentedResultKeys.has(key)))

	return <Panel
		onDismiss={onDismiss}
		size={ContentSize.Large}
		showSeparator
		titleProps={{ text: ruleId || 'Result Details' }}
		description={rule?.name as string || undefined}>
		<div className="swcDrawer">
			<Section title="Overview">
				<div className="swcDrawerFields">
					<DrawerField label="Rule" value={tryLink(() => rule.helpUri, ruleId || '—')} />
					{rule?.name && <DrawerField label="Name" value={rule.name as string} />}
					<DrawerField label="Level" value={result.level || 'warning'} />
					{result.kind && <DrawerField label="Kind" value={result.kind} />}
					<DrawerField label="Baseline" value={(result.baselineState as string) || 'new'} />
					{result.ruleIndex !== undefined && <DrawerField label="Rule Index" value={String(result.ruleIndex)} />}
				</div>
				{messageText && <div className="swcDrawerMessage">{messageText}</div>}
			</Section>

			{result.locations?.length > 0 && <Section title="Locations">
				{result.locations.map((loc, i) => {
					const ploc = loc.physicalLocation
					const uri = tryOr<string>(() => ploc.artifactLocation.uri)
					const href = uri && tryOr(() => getRepoUri(uri, result.run, ploc.region))
					return <div key={i} className="swcDrawerLocation">
						{uri
							? (href ? <Link href={href} target="_blank">{uri}</Link> : <span>{uri}</span>)
							: <span className="swcDrawerMuted">(no artifact uri)</span>}
						{tryOr(() => <span className="swcDrawerMuted"> line {ploc.region.startLine}</span>)}
					</div>
				})}
			</Section>}

			{artifacts.map(({ index, artifact }) => {
				const compare = tryOr(() => (artifact.properties as any).Compare)
				return compare && <Section key={`compare-${index}`} title={artifacts.length > 1 ? `Compare (Artifact #${index})` : 'Compare'}>
					<JsonNode name="Compare" value={compare} depth={0} defaultOpen />
				</Section>
			})}

			{artifacts.map(({ index, artifact }) =>
				<Section key={index} title={`Artifact #${index}`}>
					<JsonNode name="artifact" value={artifact} depth={0} defaultOpen />
				</Section>)}

			<Section title="Raw Result">
				<JsonNode name="result" value={sanitizedResult} depth={0} defaultOpen />
			</Section>
		</div>
	</Panel>
})

const DrawerField = ({ label, value }: { label: string, value: React.ReactNode }) =>
	<div className="swcDrawerField">
		<span className="swcDrawerFieldLabel">{label}</span>
		<span className="swcDrawerFieldValue">{value}</span>
	</div>
