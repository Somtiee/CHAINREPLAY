// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestBase} from "./utils/TestBase.sol";
import {VaultV2Fixed} from "../src/VaultV2Fixed.sol";

/// @notice Verifies the corrected vault satisfies the invariants broken by V1 and V2Broken.
contract VaultV2FixedTest is TestBase {
    VaultV2Fixed internal vault;
    address internal constant ALICE = address(0xA11CE);

    function setUp() public {
        vault = new VaultV2Fixed();
        vm.deal(ALICE, 10 ether);
    }

    function testPartialWithdrawalWorks() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vault.withdraw(0.4 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0.6 ether);
        assertEq(vault.totalDeposits(), 0.6 ether);
        assertEq(address(vault).balance, 0.6 ether);
    }

    function testFullWithdrawalWorks_V1RegressionFixed() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vault.withdraw(1 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0);
        assertEq(vault.totalDeposits(), 0);
        assertEq(address(vault).balance, 0);
    }

    function testRepeatedPartialThenFullWithdrawalSucceeds_V2RegressionFixed() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vault.withdraw(0.9 ether);
        vault.withdraw(0.09 ether);
        vault.withdraw(0.01 ether);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 0);
        assertEq(vault.totalDeposits(), 0);
        assertEq(address(vault).balance, 0);
        assertEq(ALICE.balance, 10 ether);
    }

    function testOverWithdrawalReverts() public {
        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(abi.encodeWithSelector(VaultV2Fixed.WithdrawalNotAllowed.selector, 1 ether + 1, 1 ether));
        vault.withdraw(1 ether + 1);
        vm.stopPrank();

        assertEq(vault.balanceOf(ALICE), 1 ether);
    }

    function testZeroAmountsRevert() public {
        vm.prank(ALICE);
        vm.expectRevert(VaultV2Fixed.ZeroAmount.selector);
        vault.deposit{value: 0}();

        vm.startPrank(ALICE);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(VaultV2Fixed.ZeroAmount.selector);
        vault.withdraw(0);
        vm.stopPrank();
    }

    function testFuzzWithdrawUpToBalance(uint96 depositAmount, uint96 withdrawAmount) public {
        uint256 d = uint256(depositAmount);
        uint256 w = uint256(withdrawAmount);
        if (d == 0) {
            vm.prank(ALICE);
            vm.expectRevert(VaultV2Fixed.ZeroAmount.selector);
            vault.deposit{value: 0}();
            return;
        }
        vm.deal(ALICE, d);
        vm.prank(ALICE);
        vault.deposit{value: d}();
        if (w == 0) {
            vm.prank(ALICE);
            vm.expectRevert(VaultV2Fixed.ZeroAmount.selector);
            vault.withdraw(0);
            return;
        }
        if (w > d) {
            vm.prank(ALICE);
            vm.expectRevert(abi.encodeWithSelector(VaultV2Fixed.WithdrawalNotAllowed.selector, w, d));
            vault.withdraw(w);
            return;
        }
        vm.prank(ALICE);
        vault.withdraw(w);
        assertEq(vault.balanceOf(ALICE), d - w);
        assertEq(vault.totalDeposits(), d - w);
        assertEq(address(vault).balance, d - w);
        assertEq(ALICE.balance, w);
    }
}
