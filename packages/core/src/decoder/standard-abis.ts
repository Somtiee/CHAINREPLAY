/**
 * Built-in signatures of widely used, standardised interfaces, used only as a
 * labelled fallback when no ABI for a contract is registered.
 *
 * A match means the 4-byte selector or event topic0 and the argument layout
 * are those of the standard. It does not prove the contract implements the
 * standard, so every result decoded from this set carries `standard: <label>`
 * and callers show it as such. Where two standards share a signature
 * (ERC-20 and ERC-721 `approve`/`transferFrom`) the label names both.
 *
 * Sources: EIP-20, EIP-721, EIP-1155, WETH9, EIP-173 (Ownable), EIP-6093
 * (standard token errors).
 */

import { parseAbi, type Abi } from "viem";

export interface StandardInterface {
  /** Human label shown next to a decoded value, e.g. "ERC-20". */
  readonly label: string;
  readonly abi: Abi;
}

const ERC20_ONLY = parseAbi([
  "function transfer(address to, uint256 value) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Approval(address indexed owner, address indexed spender, uint256 value)"
]);

/** Same selector in ERC-20 and ERC-721: decoded calldata cannot tell them apart. */
const ERC20_OR_721 = parseAbi([
  "function approve(address spender, uint256 value)",
  "function transferFrom(address from, address to, uint256 value)"
]);

const ERC721_ONLY = parseAbi([
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  "event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId)"
]);

/** Same signature in ERC-721 and ERC-1155. */
const ERC721_OR_1155 = parseAbi([
  "function setApprovalForAll(address operator, bool approved)",
  "event ApprovalForAll(address indexed owner, address indexed operator, bool approved)"
]);

const ERC1155_ONLY = parseAbi([
  "function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes data)",
  "function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] values, bytes data)",
  "event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value)",
  "event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values)",
  "event URI(string value, uint256 indexed id)"
]);

const WETH9 = parseAbi([
  "function deposit() payable",
  "function withdraw(uint256 wad)",
  "event Deposit(address indexed dst, uint256 wad)",
  "event Withdrawal(address indexed src, uint256 wad)"
]);

const OWNABLE = parseAbi([
  "function transferOwnership(address newOwner)",
  "function renounceOwnership()",
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)"
]);

const EIP6093_ERRORS = parseAbi([
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InvalidSender(address sender)",
  "error ERC20InvalidReceiver(address receiver)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InvalidApprover(address approver)",
  "error ERC20InvalidSpender(address spender)",
  "error ERC721InvalidOwner(address owner)",
  "error ERC721NonexistentToken(uint256 tokenId)",
  "error ERC721IncorrectOwner(address sender, uint256 tokenId, address owner)",
  "error ERC721InvalidSender(address sender)",
  "error ERC721InvalidReceiver(address receiver)",
  "error ERC721InsufficientApproval(address operator, uint256 tokenId)",
  "error ERC721InvalidApprover(address approver)",
  "error ERC721InvalidOperator(address operator)",
  "error ERC1155InsufficientBalance(address sender, uint256 balance, uint256 needed, uint256 tokenId)",
  "error ERC1155InvalidSender(address sender)",
  "error ERC1155InvalidReceiver(address receiver)",
  "error ERC1155MissingApprovalForAll(address operator, address owner)",
  "error ERC1155InvalidApprover(address approver)",
  "error ERC1155InvalidOperator(address operator)",
  "error ERC1155InvalidArrayLength(uint256 idsLength, uint256 valuesLength)"
]);

/** Ordered: the first interface whose item decodes wins. */
export const STANDARD_INTERFACES: readonly StandardInterface[] = Object.freeze([
  { label: "ERC-20", abi: ERC20_ONLY },
  { label: "ERC-20 or ERC-721", abi: ERC20_OR_721 },
  { label: "ERC-721", abi: ERC721_ONLY },
  { label: "ERC-721 or ERC-1155", abi: ERC721_OR_1155 },
  { label: "ERC-1155", abi: ERC1155_ONLY },
  { label: "WETH9", abi: WETH9 },
  { label: "Ownable (EIP-173)", abi: OWNABLE },
  { label: "EIP-6093 token error", abi: EIP6093_ERRORS }
]);
