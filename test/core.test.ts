import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { analyze, applyInsertions, constructorAt, missingGetters, planGetters, propertyAt } from '../src/core';

function generate(source: string, names?: string[]): string {
    const [constructor] = analyze(source);
    assert.ok(constructor, 'constructor not found');
    return applyInsertions(source, planGetters(source, constructor, names));
}

const routeStop = `<?php

final readonly class RouteStop
{
    public function __construct(private RouteStopId $id, private CustomerOrder $customerOrder, private int $position, private Stop $stop)
    {
    }
}
`;

describe('analyze', () => {
    it('finds promoted properties with their types', () => {
        const [constructor] = analyze(routeStop);

        assert.deepEqual(
            constructor.properties.map((property) => [property.visibility, property.type, property.name]),
            [
                ['private', 'RouteStopId', 'id'],
                ['private', 'CustomerOrder', 'customerOrder'],
                ['private', 'int', 'position'],
                ['private', 'Stop', 'stop'],
            ],
        );
    });

    it('handles attributes, defaults, nullable and union types on multiple lines', () => {
        const source = `<?php
final class CustomerOrderRequest
{
    /**
     * @param list<StopRequest> $stops
     * @param array<string, mixed> $meta
     */
    public function __construct(
        #[Assert\\NotBlank(normalizer: 'trim')]
        #[Assert\\Length(max: 255, message: 'a, b')]
        public string $name,
        private readonly ?string $vatId = null,
        protected int|float $weight = 1,
        #[Assert\\Count(min: 2)] private array $stops = [],
        private array $meta = ['a' => [1, 2]],
        string $notPromoted = 'x',
        private \\DateTimeImmutable $at = new \\DateTimeImmutable('now'), // trailing comment
    ) {
    }
}
`;
        const [constructor] = analyze(source);

        assert.deepEqual(
            constructor.properties.map((property) => [property.visibility, property.type, property.name, property.docType]),
            [
                ['public', 'string', 'name', null],
                ['private', '?string', 'vatId', null],
                ['protected', 'int|float', 'weight', null],
                ['private', 'array', 'stops', 'list<StopRequest>'],
                ['private', 'array', 'meta', 'array<string, mixed>'],
                ['private', '\\DateTimeImmutable', 'at', null],
            ],
        );
    });

    it('treats asymmetric visibility as publicly readable', () => {
        const source = `<?php
class Money
{
    public function __construct(public private(set) int $amount, private(set) string $currency, private int $scale)
    {
    }
}
`;
        const [constructor] = analyze(source);

        assert.deepEqual(
            missingGetters(source, constructor).map((property) => property.name),
            ['scale'],
        );
    });

    it('ignores parentheses inside strings and comments', () => {
        const source = `<?php
class A
{
    public function __construct(
        private string $a = ')', // )
        /* ( */ private string $b = "(",
    ) {
    }
}
`;
        assert.deepEqual(analyze(source)[0].properties.map((property) => property.name), ['a', 'b']);
    });
});

describe('planGetters', () => {
    it('generates all getters right after the constructor in parameter order', () => {
        assert.equal(generate(routeStop), `<?php

final readonly class RouteStop
{
    public function __construct(private RouteStopId $id, private CustomerOrder $customerOrder, private int $position, private Stop $stop)
    {
    }

    public function id(): RouteStopId
    {
        return $this->id;
    }

    public function customerOrder(): CustomerOrder
    {
        return $this->customerOrder;
    }

    public function position(): int
    {
        return $this->position;
    }

    public function stop(): Stop
    {
        return $this->stop;
    }
}
`);
    });

    it('skips existing getters and keeps parameter order around them', () => {
        const source = `<?php
final class Customer
{
    public function __construct(private CustomerId $id, private OrganizationId $organizationId, private ?string $vatId)
    {
        $this->contacts = new ArrayCollection();
    }

    public function organizationId(): OrganizationId
    {
        return $this->organizationId;
    }

    public function rename(string $name): void
    {
    }
}
`;
        assert.equal(generate(source), `<?php
final class Customer
{
    public function __construct(private CustomerId $id, private OrganizationId $organizationId, private ?string $vatId)
    {
        $this->contacts = new ArrayCollection();
    }

    public function id(): CustomerId
    {
        return $this->id;
    }

    public function organizationId(): OrganizationId
    {
        return $this->organizationId;
    }

    public function vatId(): ?string
    {
        return $this->vatId;
    }

    public function rename(string $name): void
    {
    }
}
`);
    });

    it('generates a single getter when asked for one property', () => {
        const result = generate(routeStop, ['position']);

        assert.match(result, /public function position\(\): int/);
        assert.doesNotMatch(result, /public function id\(\)/);
    });

    it('adds a @return tag when the docblock type is more precise than the native type', () => {
        const source = `<?php
final class CustomerOrder
{
    /**
     * @param list<Stop> $stops
     */
    public function __construct(private array $stops, private ?string $customerReference)
    {
    }
}
`;
        const result = generate(source);

        assert.match(result, /    \/\*\* @return list<Stop> \*\/\n    public function stops\(\): array\n/);
        assert.match(result, /    public function customerReference\(\): \?string\n/);
        assert.doesNotMatch(result, /@return \?string/);
    });

    it('omits the return type for untyped properties and keeps tabs and CRLF', () => {
        const source = '<?php\r\nclass A\r\n{\r\n\tpublic function __construct(private $value)\r\n\t{\r\n\t}\r\n}\r\n';

        assert.equal(
            generate(source),
            '<?php\r\nclass A\r\n{\r\n\tpublic function __construct(private $value)\r\n\t{\r\n\t}\r\n\r\n'
                + '\tpublic function value()\r\n\t{\r\n\t\treturn $this->value;\r\n\t}\r\n}\r\n',
        );
    });

    it('does nothing when every property already has a getter', () => {
        const once = generate(routeStop);

        assert.equal(generate(once), once);
    });

    it('treats method names case-insensitively, as PHP does', () => {
        const source = `<?php
class A
{
    public function __construct(private int $id)
    {
    }

    public function ID(): int
    {
        return $this->id;
    }
}
`;
        assert.equal(generate(source), source);
    });

    it('works on the constructor of the class under the cursor when a file has several classes', () => {
        const source = `<?php
class A
{
    public function __construct(private int $a)
    {
    }
}

class B
{
    public function __construct(private int $b)
    {
    }
}
`;
        const constructors = analyze(source);
        const offset = source.indexOf('private int $b');
        const constructor = constructorAt(constructors, offset);

        assert.ok(constructor);
        assert.equal(propertyAt(constructor, offset)?.name, 'b');

        const result = applyInsertions(source, planGetters(source, constructor));

        assert.match(result, /class B\n\{\n    public function __construct\(private int \$b\)\n    \{\n    \}\n\n    public function b\(\): int/);
        assert.doesNotMatch(result, /function a\(\)/);
    });
});
